CREATE TABLE encounters (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id        uuid NOT NULL,
  branch_id              uuid,
  patient_id             uuid NOT NULL,
  doctor_id              uuid,
  appointment_id         uuid,
  encounter_type         text NOT NULL CHECK (encounter_type IN ('in_person','video','imported')),
  status                 text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed','entered_in_error')),
  started_at             timestamptz NOT NULL,
  ended_at               timestamptz,
  reason_text            text CHECK (length(reason_text) <= 1000),
  external_provider_name text,                   -- imported: Practitioner display only
  external_facility_name text,
  patient_summary        text CHECK (length(patient_summary) <= 4000),  -- doctor-written, patient-facing (D5)
  patient_summary_released_at timestamptz,
  source_system          text NOT NULL DEFAULT 'native' CHECK (source_system IN ('native','synthea')),
  source_ref             text,
  closed_at              timestamptz,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, branch_id)  REFERENCES branches (organization_id, id),
  FOREIGN KEY (organization_id, patient_id) REFERENCES patients (organization_id, id),
  FOREIGN KEY (organization_id, doctor_id)  REFERENCES doctors  (organization_id, id),
  FOREIGN KEY (organization_id, appointment_id, patient_id) REFERENCES appointments (organization_id, id, patient_id),
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, id, doctor_id),       -- target: author must be the encounter's doctor
  UNIQUE (organization_id, appointment_id),
  CHECK (encounter_type = 'imported' OR (doctor_id IS NOT NULL AND branch_id IS NOT NULL)),
  CHECK ((encounter_type = 'imported') = (source_system = 'synthea')),
  CHECK (ended_at IS NULL OR ended_at >= started_at),
  CHECK (patient_summary_released_at IS NULL OR patient_summary IS NOT NULL)
);
CREATE UNIQUE INDEX encounters_source_uq ON encounters (organization_id, source_system, source_ref) WHERE source_ref IS NOT NULL;
CREATE INDEX encounters_patient_idx ON encounters (organization_id, patient_id, started_at DESC);
CREATE INDEX encounters_doctor_idx  ON encounters (organization_id, doctor_id, started_at DESC);

CREATE TABLE soap_notes (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL,
  encounter_id     uuid NOT NULL,
  author_doctor_id uuid NOT NULL,
  version          integer NOT NULL CHECK (version >= 1),
  status           text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','signed')),
  draft_revision   integer NOT NULL DEFAULT 1 CHECK (draft_revision >= 1),
  subjective       text CHECK (length(subjective) <= 20000),
  objective        text CHECK (length(objective)  <= 20000),
  assessment       text CHECK (length(assessment) <= 20000),
  plan             text CHECK (length(plan)       <= 20000),
  amendment_reason text CHECK (length(amendment_reason) <= 1000),
  signed_at        timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, encounter_id, author_doctor_id) REFERENCES encounters (organization_id, id, doctor_id),
  UNIQUE (organization_id, id),
  UNIQUE (encounter_id, version),
  CHECK ((status = 'signed') = (signed_at IS NOT NULL)),
  CHECK (version = 1 OR amendment_reason IS NOT NULL)
);
CREATE UNIQUE INDEX soap_notes_one_draft_uq ON soap_notes (encounter_id) WHERE status = 'draft';
CREATE TRIGGER soap_notes_immutable BEFORE UPDATE OR DELETE ON soap_notes
  FOR EACH ROW EXECUTE FUNCTION forbid_change_when_frozen('old.status = ''signed''');

CREATE TABLE diagnoses (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id       uuid NOT NULL,
  patient_id            uuid NOT NULL,
  encounter_id          uuid,
  code_system           text NOT NULL CHECK (code_system IN ('icd10','snomed')),
  code                  text NOT NULL CHECK (length(code) <= 32),
  display               text NOT NULL CHECK (length(display) <= 500),
  clinical_status       text NOT NULL DEFAULT 'active' CHECK (clinical_status IN ('active','recurrence','remission','resolved','inactive')),
  verification_status   text NOT NULL DEFAULT 'confirmed' CHECK (verification_status IN ('provisional','confirmed','refuted','entered_in_error')),
  onset_date            date,
  abatement_date        date,
  recorded_by_doctor_id uuid,
  source_system         text NOT NULL DEFAULT 'native' CHECK (source_system IN ('native','synthea')),
  source_ref            text,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, patient_id)   REFERENCES patients   (organization_id, id),
  FOREIGN KEY (organization_id, encounter_id) REFERENCES encounters (organization_id, id),
  FOREIGN KEY (organization_id, recorded_by_doctor_id) REFERENCES doctors (organization_id, id),
  UNIQUE (organization_id, id),
  CHECK (source_system <> 'native' OR recorded_by_doctor_id IS NOT NULL),
  CHECK (abatement_date IS NULL OR onset_date IS NULL OR abatement_date >= onset_date)
);
CREATE UNIQUE INDEX diagnoses_source_uq ON diagnoses (organization_id, source_system, source_ref) WHERE source_ref IS NOT NULL;
CREATE INDEX diagnoses_patient_idx ON diagnoses (organization_id, patient_id, clinical_status);

CREATE TABLE allergies (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id       uuid NOT NULL,
  patient_id            uuid NOT NULL,
  substance_code_system text CHECK (substance_code_system IN ('snomed','rxnorm','other')),
  substance_code        text,
  substance_display     text NOT NULL CHECK (length(substance_display) <= 300),
  category              text CHECK (category IN ('food','medication','environment','biologic')),
  criticality           text CHECK (criticality IN ('low','high','unable_to_assess')),
  reaction              text CHECK (length(reaction) <= 1000),
  status                text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive','resolved','entered_in_error')),
  recorded_by_doctor_id uuid,
  source_system         text NOT NULL DEFAULT 'native' CHECK (source_system IN ('native','synthea')),
  source_ref            text,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, patient_id) REFERENCES patients (organization_id, id),
  FOREIGN KEY (organization_id, recorded_by_doctor_id) REFERENCES doctors (organization_id, id),
  UNIQUE (organization_id, id)
);
CREATE UNIQUE INDEX allergies_source_uq ON allergies (organization_id, source_system, source_ref) WHERE source_ref IS NOT NULL;
CREATE INDEX allergies_patient_idx ON allergies (organization_id, patient_id) WHERE status = 'active';

CREATE TABLE prescriptions (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id          uuid NOT NULL,
  patient_id               uuid NOT NULL,
  encounter_id             uuid,
  prescriber_doctor_id     uuid,
  status                   text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','completed','cancelled','entered_in_error')),
  signed_at                timestamptz,
  notes                    text CHECK (length(notes) <= 2000),
  external_prescriber_name text,
  source_system            text NOT NULL DEFAULT 'native' CHECK (source_system IN ('native','synthea')),
  source_ref               text,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, patient_id) REFERENCES patients (organization_id, id),
  FOREIGN KEY (organization_id, encounter_id, prescriber_doctor_id) REFERENCES encounters (organization_id, id, doctor_id),
  UNIQUE (organization_id, id),
  CHECK (source_system <> 'native' OR (encounter_id IS NOT NULL AND prescriber_doctor_id IS NOT NULL)),
  CHECK (source_system <> 'native' OR status = 'cancelled' OR ((status = 'draft') = (signed_at IS NULL)))
);
CREATE UNIQUE INDEX prescriptions_source_uq ON prescriptions (organization_id, source_system, source_ref) WHERE source_ref IS NOT NULL;
CREATE INDEX prescriptions_patient_idx ON prescriptions (organization_id, patient_id, created_at DESC);

CREATE TABLE prescription_items (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id        uuid NOT NULL,
  prescription_id        uuid NOT NULL,
  medication_code_system text CHECK (medication_code_system IN ('rxnorm','other')),
  medication_code        text,
  medication_display     text NOT NULL CHECK (length(medication_display) <= 300),
  dose                   text CHECK (length(dose) <= 100),
  route                  text CHECK (length(route) <= 50),
  frequency              text CHECK (length(frequency) <= 100),
  duration_days          smallint CHECK (duration_days > 0),
  quantity               numeric(10,2) CHECK (quantity > 0),
  refills                smallint NOT NULL DEFAULT 0 CHECK (refills BETWEEN 0 AND 12),
  instructions           text CHECK (length(instructions) <= 1000),
  sort_order             smallint NOT NULL DEFAULT 0,
  FOREIGN KEY (organization_id, prescription_id) REFERENCES prescriptions (organization_id, id) ON DELETE CASCADE,
  UNIQUE (organization_id, id)
);
CREATE INDEX prescription_items_rx_idx ON prescription_items (prescription_id);

-- R3: signed prescriptions
CREATE OR REPLACE FUNCTION prescriptions_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'draft' AND OLD.signed_at IS NULL THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'prescription % is signed and cannot be deleted', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status','updated_at']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','updated_at']) THEN
    RAISE EXCEPTION 'prescription % is signed; only status may change', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER prescriptions_guard BEFORE UPDATE OR DELETE ON prescriptions
  FOR EACH ROW EXECUTE FUNCTION prescriptions_guard();

CREATE OR REPLACE FUNCTION prescription_items_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p_status text; p_source text;
BEGIN
  IF TG_OP IN ('UPDATE','DELETE') THEN
    SELECT status INTO p_status FROM prescriptions
     WHERE organization_id = OLD.organization_id AND id = OLD.prescription_id FOR SHARE;
    -- parent not found during DELETE = cascade from deleting a draft parent
    IF p_status IS NOT NULL AND p_status <> 'draft' THEN
      RAISE EXCEPTION 'items of signed prescription % are frozen', OLD.prescription_id USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP IN ('INSERT','UPDATE') THEN
    SELECT status, source_system INTO p_status, p_source FROM prescriptions
     WHERE organization_id = NEW.organization_id AND id = NEW.prescription_id FOR SHARE;
    IF p_status <> 'draft' AND NOT (TG_OP = 'INSERT' AND p_source <> 'native') THEN   -- Synthea seed may add items
      RAISE EXCEPTION 'items of signed prescription % are frozen', NEW.prescription_id USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER prescription_items_guard BEFORE INSERT OR UPDATE OR DELETE ON prescription_items
  FOR EACH ROW EXECUTE FUNCTION prescription_items_guard();

-- R5: verified patients only
CREATE OR REPLACE FUNCTION require_verified_patient() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- nested IF: PL/pgSQL does not short-circuit field resolution, and invoices has no source_system
  IF TG_TABLE_NAME = 'encounters' THEN
    IF NEW.source_system <> 'native' THEN RETURN NULL; END IF;     -- imported history is exempt
  END IF;
  IF NOT EXISTS (SELECT 1 FROM patients p
                 WHERE p.organization_id = NEW.organization_id AND p.id = NEW.patient_id
                   AND p.verification_status = 'verified') THEN
    RAISE EXCEPTION 'patient % must be verified before %', NEW.patient_id, TG_TABLE_NAME
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER encounters_verified_patient AFTER INSERT ON encounters
  FOR EACH ROW EXECUTE FUNCTION require_verified_patient();


CREATE INDEX encounters_open_branch_doctor_idx
  ON encounters (organization_id, doctor_id, branch_id) WHERE status = 'open';

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['encounters', 'soap_notes', 'diagnoses', 'allergies',
                           'prescriptions', 'prescription_items']
  LOOP
    PERFORM attach_tenant_rls(t::regclass);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['encounters', 'soap_notes', 'diagnoses', 'allergies', 'prescriptions']
  LOOP
    PERFORM attach_set_updated_at(t::regclass);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['encounters', 'diagnoses', 'allergies']
  LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %I FOR EACH ROW EXECUTE FUNCTION forbid_delete()',
                   t || '_no_delete', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON encounters, soap_notes, diagnoses, allergies,
  prescriptions, prescription_items TO clinic_app;
REVOKE ALL ON encounters, soap_notes, diagnoses, allergies, prescriptions, prescription_items
  FROM clinic_worker;
