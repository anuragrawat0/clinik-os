# D40 · Appointment booking and lifecycle

Status: Accepted and implemented in M2c.

Staff booking and rescheduling validate the active patient, doctor, branch and doctor assignment. Pending patient verification permits booking. Starts at or before the current instant return `422 APPOINTMENT_IN_PAST`, including overrides. The requested instant must match the start of a free slot for the selected mode. The slot sets the duration. A separately authorized override accepts a duration of 5–240 minutes and records `appointment.override_used`. PostgreSQL enforces doctor and patient separation with half-open GiST exclusion constraints. Cancelled and no-show rows release the slot.

Confirmation uses the appointment management grant. Scheduled appointments can be confirmed. Scheduled or confirmed appointments can be checked in or cancelled. A no-show requires the same starting states and an instant after the appointment start. The assigned doctor can complete a checked-in or in-progress appointment. Entering in-progress belongs to M3. Staff cancellation uses `patient_request`, `clinic_request`, `doctor_unavailable` or `other`.

Rescheduling a scheduled or confirmed appointment requires its current integer version in `If-Match`. A successful reschedule increments the version. The slot check excludes the appointment being moved. A weekly or biweekly series retains the selected branch wall-clock time and slot duration for all occurrences. Cancelling a series applies the appointment cancellation rules to scheduled or confirmed occurrences that start in the future.

Booking uses the organization's existing mutation lock to coordinate with role and availability changes. The same transaction stores the body hash, status and replay response for an organization, user and key. Successful booking responses contain only the appointment ID, status and version. The key expires in 24 hours.

- [Appointment service](../../apps/api/src/modules/scheduling/appointment.service.ts)
- [Booking and lifecycle tests](../../apps/api/test/http/m2c-appointments.e2e.spec.ts)

**2026-12-07 replay note.** The service checks the key under the organization lock before evaluating availability. The successful response is stored as the last write in the booking transaction.
