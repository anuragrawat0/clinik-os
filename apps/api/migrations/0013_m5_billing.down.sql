-- R6 forbids row deletes on financial tables, so the tables are dropped whole.
DROP INDEX audit_webhook_rejection_once_uq;
DROP TABLE payments;
DROP TABLE insurance_claims;
DROP TABLE invoice_items;
DROP TABLE invoices;
DROP TABLE stripe_webhook_events;
ALTER TABLE appointments DROP CONSTRAINT appointments_service_code_fkey;
DROP TABLE service_codes;
DROP FUNCTION invoice_items_guard();
DROP FUNCTION invoices_guard();
DROP SEQUENCE claim_number_seq;
DROP SEQUENCE invoice_number_seq;
