-- D66: the migration owner must see both sides during FK validation.
ALTER TABLE appointments NO FORCE ROW LEVEL SECURITY;
ALTER TABLE service_codes NO FORCE ROW LEVEL SECURITY;
ALTER TABLE appointments DROP CONSTRAINT appointments_service_code_fkey;
ALTER TABLE appointments ADD CONSTRAINT appointments_service_code_fkey
  FOREIGN KEY (organization_id, service_code_id) REFERENCES service_codes (organization_id, id);
ALTER TABLE service_codes FORCE ROW LEVEL SECURITY;
ALTER TABLE appointments FORCE ROW LEVEL SECURITY;
