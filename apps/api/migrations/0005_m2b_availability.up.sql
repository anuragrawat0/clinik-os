CREATE TABLE availability_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  doctor_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  iso_weekday smallint NOT NULL CHECK (iso_weekday BETWEEN 1 AND 7),
  start_minute smallint NOT NULL CHECK (start_minute BETWEEN 0 AND 1439),
  end_minute smallint NOT NULL CHECK (end_minute BETWEEN 1 AND 1440),
  slot_minutes smallint NOT NULL CHECK (slot_minutes BETWEEN 5 AND 240),
  visit_mode text NOT NULL DEFAULT 'both' CHECK (visit_mode IN ('in_person','video','both')),
  effective_from date NOT NULL,
  effective_to date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, doctor_id) REFERENCES doctors (organization_id, id),
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches (organization_id, id),
  UNIQUE (organization_id, id),
  CHECK (end_minute > start_minute),
  CHECK (effective_to IS NULL OR effective_to >= effective_from),
  CONSTRAINT availability_rules_no_overlap EXCLUDE USING gist (
    doctor_id WITH =,
    iso_weekday WITH =,
    int4range(start_minute, end_minute) WITH &&,
    daterange(effective_from, effective_to, '[]') WITH &&
  )
);

CREATE TABLE availability_exceptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  doctor_id uuid NOT NULL,
  branch_id uuid,
  kind text NOT NULL CHECK (kind IN ('unavailable','extra')),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  reason text CHECK (length(reason) <= 500),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, doctor_id) REFERENCES doctors (organization_id, id),
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches (organization_id, id),
  UNIQUE (organization_id, id),
  CHECK (ends_at > starts_at),
  CHECK (kind = 'unavailable' OR branch_id IS NOT NULL)
);
CREATE INDEX availability_exceptions_range_idx
  ON availability_exceptions USING gist (doctor_id, tstzrange(starts_at, ends_at));

SELECT attach_tenant_rls('availability_rules');
SELECT attach_tenant_rls('availability_exceptions');
SELECT attach_set_updated_at('availability_rules');
GRANT SELECT, INSERT, UPDATE, DELETE ON availability_rules, availability_exceptions TO clinic_app;
