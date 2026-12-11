# D44 · Patient links in audit events

Accepted 2026-12-07. Implements the patient filter described in DATABASE_DESIGN §9 for M2 writes.

`AuditEvent.patientId` is optional. Patient creation, duplicate acknowledgement, update, verification, duplicate marking, and deactivation link the patient whose record the action concerns. Insurance policy changes use the policy's patient. Appointment bookings, lifecycle changes, overrides, and series creation and cancellation use the appointment or series patient. Worker mismatch audits link a patient only when the tenant-scoped lookup establishes a single patient.

`GET /audit-logs?patientId=` returns events with that patient ID within the authorized organization. Existing rows retain their original values under the append-only rule. The existing column and index support the filter.

- [Audit writer](../../apps/api/src/core/audit/audit-writer.ts)
- [Audit reader](../../apps/api/src/core/audit/audit-reader.ts)
