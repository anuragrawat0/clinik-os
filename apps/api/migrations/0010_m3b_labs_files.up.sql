CREATE TABLE lab_orders (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id    uuid NOT NULL,
  patient_id         uuid NOT NULL,
  encounter_id       uuid NOT NULL,
  ordering_doctor_id uuid NOT NULL,
  status             text NOT NULL DEFAULT 'ordered' CHECK (status IN ('ordered','specimen_collected','resulted','cancelled')),
  priority           text NOT NULL DEFAULT 'routine' CHECK (priority IN ('routine','urgent')),
  clinical_notes     text CHECK (length(clinical_notes) <= 2000),
  ordered_at         timestamptz NOT NULL DEFAULT now(),
  resulted_at        timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, patient_id) REFERENCES patients (organization_id, id),
  FOREIGN KEY (organization_id, encounter_id, ordering_doctor_id) REFERENCES encounters (organization_id, id, doctor_id),
  UNIQUE (organization_id, id)
);
CREATE INDEX lab_orders_patient_idx ON lab_orders (organization_id, patient_id, ordered_at DESC);
CREATE INDEX lab_orders_open_idx    ON lab_orders (organization_id, status) WHERE status IN ('ordered','specimen_collected');

CREATE TABLE lab_order_tests (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  lab_order_id    uuid NOT NULL,
  loinc_code      text,
  test_name       text NOT NULL CHECK (length(test_name) <= 300),
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','resulted','cancelled')),
  FOREIGN KEY (organization_id, lab_order_id) REFERENCES lab_orders (organization_id, id),
  UNIQUE (organization_id, id)
);
CREATE INDEX lab_order_tests_order_idx ON lab_order_tests (lab_order_id);

CREATE TABLE files (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  patient_id      uuid NOT NULL,
  uploaded_by     uuid NOT NULL REFERENCES users(id),
  storage_key     text NOT NULL UNIQUE,         -- '<org_id>/<file_id>' ; never user-supplied
  original_name   text NOT NULL CHECK (length(original_name) <= 255),
  content_type    text NOT NULL CHECK (content_type IN ('application/pdf','image/png','image/jpeg')),
  size_bytes      bigint NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 20971520),   -- 20 MB
  sha256          bytea,
  purpose         text NOT NULL CHECK (purpose IN ('lab_report','clinical_attachment')),
  status          text NOT NULL DEFAULT 'pending_upload' CHECK (status IN ('pending_upload','available','rejected','deleted')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, patient_id) REFERENCES patients (organization_id, id),
  UNIQUE (organization_id, id)
);
CREATE INDEX files_patient_idx ON files (organization_id, patient_id);

CREATE TABLE observations (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id        uuid NOT NULL,
  patient_id             uuid NOT NULL,
  encounter_id           uuid,
  lab_order_test_id      uuid,
  category               text NOT NULL CHECK (category IN ('vital_signs','laboratory','social_history','survey','other')),
  code_system            text NOT NULL DEFAULT 'loinc' CHECK (code_system IN ('loinc','snomed','local')),
  code                   text NOT NULL CHECK (length(code) <= 32),
  display                text NOT NULL CHECK (length(display) <= 300),
  value_numeric          numeric,
  value_text             text CHECK (length(value_text) <= 2000),
  unit                   text CHECK (length(unit) <= 32),
  reference_low          numeric,
  reference_high         numeric,
  interpretation         text CHECK (interpretation IN ('normal','low','high','critical','abnormal')),
  status                 text NOT NULL DEFAULT 'final' CHECK (status IN ('preliminary','final','amended','entered_in_error')),
  error_reason           text CHECK (error_reason IS NULL OR (length(error_reason) BETWEEN 1 AND 1000 AND status = 'entered_in_error')),
  effective_at           timestamptz NOT NULL,
  recorded_by            uuid REFERENCES users(id),
  file_id                uuid,
  released_to_patient_at timestamptz,
  source_system          text NOT NULL DEFAULT 'native' CHECK (source_system IN ('native','synthea')),
  source_ref             text,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, patient_id)        REFERENCES patients        (organization_id, id),
  FOREIGN KEY (organization_id, encounter_id)      REFERENCES encounters      (organization_id, id),
  FOREIGN KEY (organization_id, lab_order_test_id) REFERENCES lab_order_tests (organization_id, id),
  FOREIGN KEY (organization_id, file_id)           REFERENCES files           (organization_id, id),
  UNIQUE (organization_id, id),
  CHECK (value_numeric IS NOT NULL OR value_text IS NOT NULL OR file_id IS NOT NULL),
  CHECK (lab_order_test_id IS NULL OR category = 'laboratory'),
  CHECK (reference_low IS NULL OR reference_high IS NULL OR reference_low <= reference_high)
);
CREATE UNIQUE INDEX observations_source_uq ON observations (organization_id, source_system, source_ref) WHERE source_ref IS NOT NULL;
CREATE INDEX observations_patient_idx ON observations (organization_id, patient_id, category, effective_at DESC);
CREATE INDEX observations_test_idx    ON observations (lab_order_test_id) WHERE lab_order_test_id IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['lab_orders','lab_order_tests','files','observations']
  LOOP
    PERFORM attach_tenant_rls(t::regclass);
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %I FOR EACH ROW EXECUTE FUNCTION forbid_delete()', t || '_no_delete', t);
  END LOOP;

  PERFORM attach_set_updated_at('lab_orders'::regclass);
  PERFORM attach_set_updated_at('observations'::regclass);
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON lab_orders, lab_order_tests, files, observations TO clinic_app;
REVOKE ALL ON lab_orders, lab_order_tests, files, observations FROM clinic_worker;
