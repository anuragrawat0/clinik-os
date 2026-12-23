-- Validation changes neither the definition nor data. 0013 has this same valid FK.
-- Refuse to record a rollback if the expected constraint has disappeared.
ALTER TABLE appointments VALIDATE CONSTRAINT appointments_service_code_fkey;
