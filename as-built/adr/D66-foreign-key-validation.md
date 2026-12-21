# D66 · Foreign keys on populated FORCE RLS tables

Accepted by the owner for M7 on 2026-12-22.

A migration adding a foreign key to an existing FORCE RLS table must let the migration owner see both sides during validation. Otherwise validation may see no child rows, or a visible child may appear to have no parent. This decision applies only to foreign keys. CHECK validation is unaffected.

Within the migration transaction, lift FORCE on both tables, add the key and restore FORCE on both. Keep RLS enabled and runtime grants unchanged. Failure rolls back the DDL, including both FORCE changes. Runtime services continue to use transaction-local tenant context.

[0014](../../apps/api/migrations/0014_m7_validate_service_code.up.sql) drops and recreates `appointments_service_code_fkey` on `(organization_id, service_code_id)` referencing `service_codes(organization_id, id)`. The definition is identical to 0013. VALIDATE alone skips a key already marked valid. Down verifies the key is present and retains the identical 0013 schema. No data repair is implied.

Exercise as `clinic_migrator` from populated 0013. A valid link must survive up/down/up with identical catalogue and FORCE flags. A dangling row must raise 23503 naming this key and leave the original schema and migration ledger intact.
