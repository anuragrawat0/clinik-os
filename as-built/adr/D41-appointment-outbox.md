# D41 · Appointment notification outbox

Status: Accepted and implemented in M2c.

Synchronous appointment events write outbox rows using the booking transaction. A single booking writes a confirmation and a 24-hour reminder when the reminder is still due in the future. A series writes one `appointment.series_confirmation` plus an eligible reminder for each occurrence. Rescheduling cancels the previous pending reminder and writes a new one for the new version when eligible. Cancelling an appointment cancels its pending reminder and writes a cancellation notice. Reminders use `reminder24h:<appointmentId>:<version>` as the dedupe key.

A patient email address is required to enqueue a notice. Appointment payloads contain the appointment, patient, doctor and branch IDs, plus the branch-local date and time and the branch and doctor display names. The series confirmation contains the series ID, each occurrence's branch-local date and time, the branch name and the doctor's display name. M2d owns delivery templates, worker grants and reminder processing.

- [Outbox handler](../../apps/api/src/modules/notifications/appointment-outbox.ts)
- [Outbox rows and payload tests](../../apps/api/test/http/m2c-appointments.e2e.spec.ts)

## Amended 2026-12-07

Every successful reschedule with a patient email address queues one immediate `appointment.rescheduled` notice for the new version, including moves into the next 24 hours. It uses the same payload fields as the other individual appointment notices and records the new branch-local date and time. Delivery uses that recorded time for each version. The previous reminder is cancelled and a replacement is queued only when its 24-hour delivery time is still in the future.
