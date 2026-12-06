CREATE TABLE appointment_series (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL,
  branch_id        uuid NOT NULL,
  doctor_id        uuid NOT NULL,
  patient_id       uuid NOT NULL,
  frequency        text NOT NULL CHECK (frequency IN ('weekly','biweekly')),
  occurrences      smallint NOT NULL CHECK (occurrences BETWEEN 2 AND 12),
  first_starts_at  timestamptz NOT NULL,
  duration_minutes smallint NOT NULL CHECK (duration_minutes BETWEEN 5 AND 240),
  visit_mode       text NOT NULL CHECK (visit_mode IN ('in_person','video')),
  status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active','cancelled')),
  created_by       uuid NOT NULL REFERENCES users(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, branch_id)  REFERENCES branches (organization_id, id),
  FOREIGN KEY (organization_id, doctor_id)  REFERENCES doctors  (organization_id, id),
  FOREIGN KEY (organization_id, patient_id) REFERENCES patients (organization_id, id),
  UNIQUE (organization_id, id)
);

CREATE TABLE appointments (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     uuid NOT NULL,
  branch_id           uuid NOT NULL,
  doctor_id           uuid NOT NULL,
  patient_id          uuid NOT NULL,
  series_id           uuid,
  service_code_id     uuid,                  -- Tenant foreign key is added in M5.
  visit_mode          text NOT NULL CHECK (visit_mode IN ('in_person','video')),
  status              text NOT NULL DEFAULT 'scheduled'
                      CHECK (status IN ('scheduled','confirmed','checked_in','in_progress','completed','cancelled','no_show')),
  starts_at           timestamptz NOT NULL,
  ends_at             timestamptz NOT NULL,
  reason              text CHECK (length(reason) <= 500),
  booking_channel     text NOT NULL CHECK (booking_channel IN ('staff','portal')),
  booked_by           uuid NOT NULL REFERENCES users(id),
  cancelled_at        timestamptz,
  cancelled_by        uuid REFERENCES users(id),
  cancellation_reason text CHECK (length(cancellation_reason) <= 500),
  version             integer NOT NULL DEFAULT 1,    -- optimistic locking for reschedule
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, branch_id)  REFERENCES branches (organization_id, id),
  FOREIGN KEY (organization_id, doctor_id)  REFERENCES doctors  (organization_id, id),
  FOREIGN KEY (organization_id, patient_id) REFERENCES patients (organization_id, id),
  FOREIGN KEY (organization_id, series_id)  REFERENCES appointment_series (organization_id, id),
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, id, patient_id),     -- target for same-patient FKs (encounters, invoices)
  CHECK (ends_at > starts_at),
  CHECK (ends_at - starts_at <= interval '8 hours'),
  CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL)),
  CONSTRAINT appointments_no_doctor_overlap EXCLUDE USING gist (
    doctor_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&
  ) WHERE (status NOT IN ('cancelled','no_show')),
  CONSTRAINT appointments_no_patient_overlap EXCLUDE USING gist (
    patient_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&
  ) WHERE (status NOT IN ('cancelled','no_show'))
);
CREATE INDEX appointments_branch_time_idx  ON appointments (organization_id, branch_id, starts_at);
CREATE INDEX appointments_doctor_time_idx  ON appointments (organization_id, doctor_id, starts_at);
CREATE INDEX appointments_patient_time_idx ON appointments (organization_id, patient_id, starts_at DESC);
CREATE INDEX appointments_series_idx       ON appointments (series_id) WHERE series_id IS NOT NULL;

CREATE TABLE notifications (                     -- outbox + delivery record
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   uuid NOT NULL REFERENCES organizations(id),
  recipient_user_id uuid REFERENCES users(id),
  recipient_email   citext NOT NULL,
  channel           text NOT NULL DEFAULT 'email' CHECK (channel IN ('email')),
  template          text NOT NULL,                -- e.g. 'appointment.reminder_24h'
  payload           jsonb NOT NULL DEFAULT '{}',  -- ids + display data, minimal PHI
  related_type      text,
  related_id        uuid,
  dedupe_key        text NOT NULL,                -- e.g. 'reminder24h:<appointment_id>:<version>'
  scheduled_for     timestamptz NOT NULL,
  status            text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sending','sent','failed','cancelled')),
  attempts          smallint NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 10),
  last_error        text,
  sent_at           timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, dedupe_key)
);
CREATE INDEX notifications_due_idx ON notifications (scheduled_for) WHERE status = 'pending';
CREATE INDEX notifications_related_idx ON notifications (organization_id, related_type, related_id);

CREATE TABLE idempotency_keys (
  id              uuid NOT NULL DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  user_id         uuid NOT NULL REFERENCES users(id),
  idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 8 AND 128),
  route           text NOT NULL CHECK (route IN ('POST /appointments','POST /portal/profiles/:id/appointments',
                                                  'POST /portal/invoices/:id/checkout')),   -- booking + checkout only (D23)
  request_hash    bytea NOT NULL,                 -- SHA-256 of the canonicalised request body
  response_status smallint NOT NULL CHECK (response_status BETWEEN 200 AND 599),
  response_body   jsonb NOT NULL,                 -- ids + status only, never clinical content
  created_at      timestamptz NOT NULL DEFAULT now(),
  expires_at      timestamptz NOT NULL,
  PRIMARY KEY (organization_id, user_id, idempotency_key),
  UNIQUE (organization_id, id),
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '48 hours')
);

SELECT attach_tenant_rls('appointment_series');
SELECT attach_tenant_rls('appointments');
SELECT attach_tenant_rls('notifications');
SELECT attach_tenant_rls('idempotency_keys');
SELECT attach_set_updated_at('appointments');
GRANT SELECT, INSERT, UPDATE, DELETE ON appointment_series, appointments, notifications, idempotency_keys TO clinic_app;
