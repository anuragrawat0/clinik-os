-- M5 billing, payments and insurance claims (DATABASE_DESIGN §8, §10 R4–R6, §11).
-- Plain sequences, gaps allowed (D20).
CREATE SEQUENCE invoice_number_seq;
CREATE SEQUENCE claim_number_seq;

CREATE TABLE service_codes (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL REFERENCES organizations(id),
  code             text NOT NULL CHECK (code ~ '^[A-Za-z0-9._-]{1,32}$'),
  name             text NOT NULL CHECK (length(name) <= 200),
  description      text CHECK (length(description) <= 1000),
  category         text CHECK (category IN ('consultation','procedure','lab','other')),
  unit_price_minor bigint NOT NULL CHECK (unit_price_minor >= 0),
  is_active        boolean NOT NULL DEFAULT true,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, code)
);
ALTER TABLE appointments ADD CONSTRAINT appointments_service_code_fkey
  FOREIGN KEY (organization_id, service_code_id) REFERENCES service_codes (organization_id, id);

CREATE TABLE invoices (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   uuid NOT NULL,
  branch_id         uuid NOT NULL,
  patient_id        uuid NOT NULL,
  appointment_id    uuid,
  invoice_number    text,
  status            text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','issued','partially_paid','paid','void')),
  currency          char(3) NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  subtotal_minor    bigint NOT NULL DEFAULT 0 CHECK (subtotal_minor >= 0),
  discount_minor    bigint NOT NULL DEFAULT 0 CHECK (discount_minor >= 0),
  total_minor       bigint NOT NULL DEFAULT 0,
  amount_paid_minor bigint NOT NULL DEFAULT 0 CHECK (amount_paid_minor >= 0),
  issued_at         timestamptz,
  due_date          date,
  voided_at         timestamptz,
  void_reason       text CHECK (length(void_reason) <= 500),
  notes             text CHECK (length(notes) <= 2000),
  created_by        uuid NOT NULL REFERENCES users(id),
  version           integer NOT NULL DEFAULT 1,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, branch_id)  REFERENCES branches (organization_id, id),
  FOREIGN KEY (organization_id, patient_id) REFERENCES patients (organization_id, id),
  FOREIGN KEY (organization_id, appointment_id, patient_id) REFERENCES appointments (organization_id, id, patient_id),
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, id, patient_id),
  UNIQUE (organization_id, invoice_number),
  CHECK (discount_minor <= subtotal_minor),
  CHECK (total_minor = subtotal_minor - discount_minor),
  CHECK ((status = 'draft') = (invoice_number IS NULL)),
  CHECK ((status = 'draft') = (issued_at IS NULL)),
  CHECK ((status = 'void') = (voided_at IS NOT NULL)),
  CHECK (status <> 'paid' OR amount_paid_minor >= total_minor)
);
CREATE UNIQUE INDEX invoices_one_live_per_appt_uq ON invoices (organization_id, appointment_id)
  WHERE appointment_id IS NOT NULL AND status <> 'void';
CREATE INDEX invoices_patient_idx ON invoices (organization_id, patient_id, created_at DESC);
CREATE INDEX invoices_branch_status_idx ON invoices (organization_id, branch_id, status);

CREATE TABLE invoice_items (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     uuid NOT NULL,
  invoice_id          uuid NOT NULL,
  service_code_id     uuid,
  description         text NOT NULL CHECK (length(description) <= 300),
  quantity            integer NOT NULL CHECK (quantity BETWEEN 1 AND 1000),
  unit_price_minor    bigint NOT NULL CHECK (unit_price_minor >= 0),
  line_subtotal_minor bigint NOT NULL,
  sort_order          smallint NOT NULL DEFAULT 0,
  FOREIGN KEY (organization_id, invoice_id)      REFERENCES invoices      (organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, service_code_id) REFERENCES service_codes (organization_id, id),
  UNIQUE (organization_id, id),
  CHECK (line_subtotal_minor = quantity * unit_price_minor)
);
CREATE INDEX invoice_items_invoice_idx ON invoice_items (invoice_id);

CREATE TABLE insurance_claims (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id       uuid NOT NULL,
  patient_id            uuid NOT NULL,
  invoice_id            uuid NOT NULL,
  insurance_policy_id   uuid NOT NULL,
  claim_number          text NOT NULL,
  payer_reference       text,
  status                text NOT NULL DEFAULT 'draft'
                        CHECK (status IN ('draft','submitted','in_review','approved','partially_approved','rejected','paid')),
  amount_claimed_minor  bigint NOT NULL CHECK (amount_claimed_minor > 0),
  amount_approved_minor bigint CHECK (amount_approved_minor >= 0),
  submitted_at          timestamptz,
  decided_at            timestamptz,
  rejection_reason      text CHECK (length(rejection_reason) <= 1000),
  notes                 text CHECK (length(notes) <= 2000),
  created_by            uuid NOT NULL REFERENCES users(id),
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  -- Both FKs carry patient_id: the policy and the invoice must belong to the same patient.
  CONSTRAINT insurance_claims_invoice_patient_fkey
    FOREIGN KEY (organization_id, invoice_id, patient_id) REFERENCES invoices (organization_id, id, patient_id),
  CONSTRAINT insurance_claims_policy_patient_fkey
    FOREIGN KEY (organization_id, insurance_policy_id, patient_id) REFERENCES insurance_policies (organization_id, id, patient_id),
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, id, invoice_id),
  UNIQUE (organization_id, claim_number),
  CHECK (amount_approved_minor IS NULL OR amount_approved_minor <= amount_claimed_minor),
  CHECK (status = 'draft' OR submitted_at IS NOT NULL),
  CHECK (status <> 'rejected' OR rejection_reason IS NOT NULL)
);
CREATE INDEX insurance_claims_invoice_idx ON insurance_claims (organization_id, invoice_id);
CREATE INDEX insurance_claims_status_idx  ON insurance_claims (organization_id, status);

CREATE TABLE payments (
  id                         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id            uuid NOT NULL,
  invoice_id                 uuid NOT NULL,
  insurance_claim_id         uuid,
  amount_minor               bigint NOT NULL CHECK (amount_minor > 0),
  currency                   char(3) NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  method                     text NOT NULL CHECK (method IN ('stripe','cash','card_terminal','bank_transfer','insurance')),
  status                     text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','succeeded','failed','cancelled','refunded')),
  stripe_checkout_session_id text UNIQUE,
  stripe_payment_intent_id   text UNIQUE,
  recorded_by                uuid REFERENCES users(id),
  received_at                timestamptz,
  failure_reason             text CHECK (length(failure_reason) <= 500),
  -- Stripe took money that this invoice does not count: staff refund it by hand (D60).
  needs_refund               boolean NOT NULL DEFAULT false,
  created_at                 timestamptz NOT NULL DEFAULT now(),
  updated_at                 timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, invoice_id) REFERENCES invoices (organization_id, id),
  -- Carries invoice_id: an insurance payment must pay the invoice its claim was made for.
  CONSTRAINT payments_claim_invoice_fkey
    FOREIGN KEY (organization_id, insurance_claim_id, invoice_id)
    REFERENCES insurance_claims (organization_id, id, invoice_id),
  UNIQUE (organization_id, id),
  CHECK ((method = 'stripe')    = (stripe_checkout_session_id IS NOT NULL)),
  CHECK ((method = 'insurance') = (insurance_claim_id IS NOT NULL)),
  CHECK (method = 'stripe' OR recorded_by IS NOT NULL),
  CHECK (status <> 'succeeded' OR received_at IS NOT NULL)
);
CREATE INDEX payments_invoice_idx ON payments (organization_id, invoice_id);
CREATE INDEX payments_claim_idx ON payments (organization_id, insurance_claim_id)
  WHERE insurance_claim_id IS NOT NULL;

-- System table, no RLS (§11.2). Written only by the webhook handler.
CREATE TABLE stripe_webhook_events (
  event_id            text PRIMARY KEY,
  event_type          text NOT NULL,
  livemode            boolean NOT NULL CHECK (livemode = false),
  organization_id     uuid,
  payload             jsonb NOT NULL,
  received_at         timestamptz NOT NULL DEFAULT now(),
  processed_at        timestamptz,
  processing_attempts integer NOT NULL DEFAULT 0,
  last_error          text
);
CREATE INDEX stripe_events_unprocessed_idx ON stripe_webhook_events (received_at) WHERE processed_at IS NULL;

-- One rejection audit row per Stripe event outside any clinic. clinic_app cannot read audit rows
-- without an organization, so the database enforces it.
CREATE UNIQUE INDEX audit_webhook_rejection_once_uq ON audit_logs (resource_id)
  WHERE action = 'payment.webhook.rejected' AND organization_id IS NULL;

-- R4: issued invoices. Only payment and void fields may change after issue; only drafts are deleted.
CREATE OR REPLACE FUNCTION invoices_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'draft' THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'invoice % is issued and cannot be deleted', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'void'
     OR (to_jsonb(NEW) - ARRAY['status','amount_paid_minor','voided_at','void_reason','version','updated_at'])
        IS DISTINCT FROM
        (to_jsonb(OLD) - ARRAY['status','amount_paid_minor','voided_at','void_reason','version','updated_at']) THEN
    RAISE EXCEPTION 'invoice % is issued; amounts and items are frozen', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER invoices_guard BEFORE UPDATE OR DELETE ON invoices
  FOR EACH ROW EXECUTE FUNCTION invoices_guard();

CREATE OR REPLACE FUNCTION invoice_items_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE i_status text;
BEGIN
  IF TG_OP IN ('UPDATE','DELETE') THEN
    SELECT status INTO i_status FROM invoices
     WHERE organization_id = OLD.organization_id AND id = OLD.invoice_id FOR SHARE;
    -- parent not found during DELETE = cascade from deleting a draft invoice
    IF i_status IS NOT NULL AND i_status <> 'draft' THEN
      RAISE EXCEPTION 'items of issued invoice % are frozen', OLD.invoice_id USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP IN ('INSERT','UPDATE') THEN
    SELECT status INTO i_status FROM invoices
     WHERE organization_id = NEW.organization_id AND id = NEW.invoice_id FOR SHARE;
    IF i_status <> 'draft' THEN
      RAISE EXCEPTION 'items of issued invoice % are frozen', NEW.invoice_id USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER invoice_items_guard BEFORE INSERT OR UPDATE OR DELETE ON invoice_items
  FOR EACH ROW EXECUTE FUNCTION invoice_items_guard();

-- R5: invoices only for verified patients (function from 0009).
CREATE CONSTRAINT TRIGGER invoices_verified_patient AFTER INSERT ON invoices
  FOR EACH ROW EXECUTE FUNCTION require_verified_patient();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['service_codes', 'invoices', 'invoice_items', 'insurance_claims', 'payments']
  LOOP
    PERFORM attach_tenant_rls(t::regclass);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['service_codes', 'invoices', 'insurance_claims', 'payments']
  LOOP
    PERFORM attach_set_updated_at(t::regclass);
  END LOOP;
  -- R6: financial rows are never hard-deleted.
  FOREACH t IN ARRAY ARRAY['payments', 'insurance_claims', 'stripe_webhook_events']
  LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %I FOR EACH ROW EXECUTE FUNCTION forbid_delete()',
                   t || '_no_delete', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON service_codes, invoices, invoice_items, insurance_claims,
  payments, stripe_webhook_events TO clinic_app;
GRANT USAGE ON SEQUENCE invoice_number_seq, claim_number_seq TO clinic_app;
-- The worker sends reminders only (D22) and has no access to financial tables.
REVOKE ALL ON service_codes, invoices, invoice_items, insurance_claims, payments,
  stripe_webhook_events FROM clinic_worker;
REVOKE ALL ON SEQUENCE invoice_number_seq, claim_number_seq FROM clinic_worker;
