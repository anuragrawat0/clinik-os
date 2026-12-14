CREATE TABLE video_sessions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id    uuid NOT NULL,
  appointment_id     uuid NOT NULL,
  provider           text NOT NULL DEFAULT 'daily' CHECK (provider = 'daily'),
  provider_room_name text NOT NULL UNIQUE,
  status             text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','live','ended')),
  opens_at           timestamptz NOT NULL,
  closes_at          timestamptz NOT NULL,
  started_at         timestamptz,
  ended_at           timestamptz,
  ended_by           uuid REFERENCES users(id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, appointment_id) REFERENCES appointments (organization_id, id),
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, appointment_id),
  CHECK (closes_at > opens_at),
  CHECK (status <> 'ended' OR ended_at IS NOT NULL)
);

CREATE TABLE consultation_messages (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL,
  video_session_id uuid NOT NULL,
  sender_user_id   uuid NOT NULL REFERENCES users(id),
  body             text NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  created_at       timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, video_session_id) REFERENCES video_sessions (organization_id, id),
  UNIQUE (organization_id, id)
);
CREATE INDEX consultation_messages_session_idx ON consultation_messages (video_session_id, created_at);

CREATE TABLE patient_accounts (
  id              uuid NOT NULL DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  patient_id      uuid NOT NULL,
  user_id         uuid NOT NULL REFERENCES users(id),
  relationship    text NOT NULL DEFAULT 'self' CHECK (relationship = 'self'),
  linked_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, patient_id, user_id),
  UNIQUE (organization_id, id),
  FOREIGN KEY (organization_id, patient_id) REFERENCES patients (organization_id, id)
);
CREATE UNIQUE INDEX patient_accounts_self_patient_uq ON patient_accounts (organization_id, patient_id) WHERE relationship = 'self';
CREATE UNIQUE INDEX patient_accounts_self_user_uq ON patient_accounts (organization_id, user_id) WHERE relationship = 'self';
CREATE INDEX patient_accounts_user_idx ON patient_accounts (user_id);

SELECT attach_tenant_rls('video_sessions'::regclass);
SELECT attach_tenant_rls('consultation_messages'::regclass);
SELECT attach_tenant_rls('patient_accounts'::regclass);
SELECT attach_set_updated_at('video_sessions'::regclass);
CREATE POLICY own_patient_accounts ON patient_accounts FOR SELECT
  USING (app_current_org() IS NULL AND user_id = app_current_user());

GRANT SELECT, INSERT, UPDATE, DELETE ON video_sessions, patient_accounts TO clinic_app;
GRANT SELECT, INSERT ON consultation_messages TO clinic_app;
REVOKE UPDATE, DELETE ON consultation_messages FROM clinic_app;
REVOKE ALL ON video_sessions, consultation_messages, patient_accounts FROM clinic_worker;

ALTER TABLE invitations DROP CONSTRAINT invitations_role_check;
ALTER TABLE invitations DROP CONSTRAINT invitations_role_scope_check;
ALTER TABLE invitations
  ADD CONSTRAINT invitations_role_check
    CHECK (role IN ('org_owner','org_admin','branch_manager','doctor','receptionist','patient')),
  ADD CONSTRAINT invitations_role_scope_check CHECK (
    (role IN ('org_owner','org_admin') AND branch_id IS NULL AND patient_id IS NULL)
    OR (role IN ('branch_manager','doctor','receptionist') AND branch_id IS NOT NULL AND patient_id IS NULL)
    OR (role = 'patient' AND branch_id IS NULL AND patient_id IS NOT NULL)
  ),
  ADD CONSTRAINT invitations_patient_fkey FOREIGN KEY (organization_id, patient_id)
    REFERENCES patients (organization_id, id);

-- M2 supported booking video visits before a provider was available. Backfill under RLS.
DO $$
DECLARE tenant uuid;
BEGIN
  FOR tenant IN SELECT id FROM organizations LOOP
    PERFORM set_config('app.current_org_id', tenant::text, true);
    INSERT INTO video_sessions (organization_id, appointment_id, provider_room_name, opens_at, closes_at, status, started_at)
    SELECT a.organization_id, a.id, replace(gen_random_uuid()::text, '-', ''),
           a.starts_at - interval '10 minutes', a.ends_at + interval '30 minutes',
           CASE WHEN a.status = 'in_progress' THEN 'live' ELSE 'scheduled' END, e.started_at
      FROM appointments a
      LEFT JOIN encounters e ON e.organization_id = a.organization_id AND e.appointment_id = a.id
     WHERE a.organization_id = tenant AND a.visit_mode = 'video'
       AND a.status IN ('scheduled','confirmed','checked_in','in_progress');
  END LOOP;
  PERFORM set_config('app.current_org_id', '', true);
END $$;
