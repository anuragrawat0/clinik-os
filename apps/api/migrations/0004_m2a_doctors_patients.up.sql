CREATE SEQUENCE mrn_seq;

CREATE TABLE doctors (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id      uuid NOT NULL,
  user_id              uuid NOT NULL,
  display_name         text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 200),
  specialty            text,
  registration_number  text,
  default_slot_minutes smallint NOT NULL DEFAULT 15 CHECK (default_slot_minutes BETWEEN 5 AND 240),
  bio                  text CHECK (length(bio) <= 2000),
  is_active            boolean NOT NULL DEFAULT true,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, user_id) REFERENCES organization_members (organization_id, user_id),
  UNIQUE (organization_id, user_id),
  UNIQUE (organization_id, id)
);

CREATE TABLE patients (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     uuid NOT NULL REFERENCES organizations(id),
  mrn                 text NOT NULL,
  first_name          text NOT NULL CHECK (length(first_name) BETWEEN 1 AND 100),
  last_name           text NOT NULL CHECK (length(last_name) BETWEEN 1 AND 100),
  date_of_birth       date NOT NULL,
  sex_at_birth        text CHECK (sex_at_birth IN ('female','male','intersex','unknown')),
  gender              text,
  email               citext,
  phone               text,
  address_line1 text, address_line2 text, city text, region text, postal_code text,
  country             char(2),
  preferred_branch_id uuid,
  status              text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive','deceased')),
  deceased_at         timestamptz,
  verification_status text NOT NULL DEFAULT 'pending' CHECK (verification_status IN ('pending','verified')),
  verified_at         timestamptz,
  verified_by         uuid REFERENCES users(id),
  source_system       text NOT NULL DEFAULT 'manual' CHECK (source_system IN ('manual','portal','synthea')),
  source_ref          text,
  created_by          uuid REFERENCES users(id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, mrn),
  FOREIGN KEY (organization_id, preferred_branch_id) REFERENCES branches (organization_id, id),
  CHECK ((status = 'deceased') = (deceased_at IS NOT NULL)),
  CHECK ((verification_status = 'verified') = (verified_at IS NOT NULL))
);
CREATE UNIQUE INDEX patients_source_uq ON patients (organization_id, source_system, source_ref) WHERE source_ref IS NOT NULL;
CREATE INDEX patients_dob_idx ON patients (organization_id, date_of_birth);
CREATE INDEX patients_name_idx ON patients (organization_id, lower(last_name), lower(first_name));
CREATE INDEX patients_name_trgm ON patients USING gin ((lower(last_name || ' ' || first_name)) gin_trgm_ops);
CREATE INDEX patients_email_idx ON patients (organization_id, email) WHERE email IS NOT NULL;
CREATE INDEX patients_phone_idx ON patients (organization_id, phone) WHERE phone IS NOT NULL;
CREATE INDEX patients_pending_idx ON patients (organization_id, created_at) WHERE verification_status = 'pending';

CREATE TABLE insurance_policies (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  patient_id      uuid NOT NULL,
  payer_name      text NOT NULL,
  plan_name       text,
  member_id       text NOT NULL,
  group_number    text,
  valid_from      date,
  valid_to        date,
  is_primary      boolean NOT NULL DEFAULT false,
  status          text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, patient_id) REFERENCES patients (organization_id, id),
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, id, patient_id),
  CHECK (valid_to IS NULL OR valid_from IS NULL OR valid_to >= valid_from)
);
CREATE UNIQUE INDEX insurance_one_primary_uq ON insurance_policies (organization_id, patient_id) WHERE is_primary AND status = 'active';

SELECT attach_tenant_rls('doctors');
SELECT attach_tenant_rls('patients');
SELECT attach_tenant_rls('insurance_policies');
SELECT attach_set_updated_at('doctors');
SELECT attach_set_updated_at('patients');
SELECT attach_set_updated_at('insurance_policies');

GRANT SELECT, INSERT, UPDATE, DELETE ON doctors, patients, insurance_policies TO clinic_app;
GRANT USAGE ON SEQUENCE mrn_seq TO clinic_app;
GRANT SELECT ON doctors TO clinic_worker;

-- Materialize existing M1 assignments through the same tenant policy as runtime writes.
DO $$
DECLARE tenant_id uuid;
BEGIN
  FOR tenant_id IN SELECT id FROM organizations LOOP
    PERFORM set_config('app.current_org_id', tenant_id::text, true);
    INSERT INTO doctors (organization_id, user_id, display_name)
    SELECT member.organization_id, member.user_id, staff.full_name
      FROM organization_members member
      JOIN users staff ON staff.id = member.user_id
     WHERE member.organization_id = tenant_id AND member.status = 'active'
       AND EXISTS (
         SELECT 1 FROM staff_role_assignments assignment
          WHERE assignment.organization_id = member.organization_id
            AND assignment.user_id = member.user_id AND assignment.role = 'doctor'
       );
  END LOOP;
  PERFORM set_config('app.current_org_id', '', true);
END
$$;
