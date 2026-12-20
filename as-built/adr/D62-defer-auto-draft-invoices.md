# D62 · Defer D9 automatic draft invoices

**Status:** Accepted. **Owner decision:** M5 prompt.

D9 (ARCHITECTURE §11) creates a draft invoice from the appointment's service code when an appointment is completed. M5 does not implement this. Staff create drafts in the invoice builder. The invoice API accepts an optional `appointmentId`, but the builder does not offer it yet. `appointments.service_code_id` now has its tenant foreign key to `service_codes`, which an automatic draft can use later.

The automatic draft is in the [backlog](../BACKLOG.md).
