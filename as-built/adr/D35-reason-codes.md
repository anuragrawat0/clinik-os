# D35 — Reason codes for patient disposition

## Context

Staff record why they mark a patient as a duplicate or deactivate a record. Free text can carry patient identifiers into the audit trail.

## Decision

`POST /patients/:patientId/mark-duplicate` accepts only `existingPatientId`. Its audit records `reasonCode: 'duplicate_of_existing'` and that ID.

`POST /patients/:patientId/deactivate` requires `reasonCode`. The accepted values are `registered_in_error`, `patient_request`, `duplicate_of_existing`, and `other`. The duplicate reason also requires `existingPatientId`, and the audit includes it. For both actions the referenced patient must be active, in the same organization, and different from the target. Strict validation rejects unknown fields.

Staff can mark an active, pending patient as a duplicate. Organization owners and admins resolve verified duplicates through deactivation with the duplicate reason code and the existing patient ID.

## Supersedes

- DATABASE_DESIGN §5. A duplicate disposition records a reason code in the audit.
- ARCHITECTURE §6.2. The staff duplicate and deactivation actions use the reason-code request bodies.

## Evidence

- [Shared reason codes](../../packages/shared/src/patient.ts)
- [Patient controller](../../apps/api/src/modules/patients/patient.controller.ts)
- [Patient audit and validation tests](../../apps/api/test/http/m2a-patients.e2e.spec.ts)
