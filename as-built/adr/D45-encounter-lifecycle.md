# D45 · Encounter lifecycle

Amends [D40](D40-appointment-booking.md) and [D38](D38-schedule-role-removal-veto.md).

The assigned doctor starts a checked-in appointment through `POST /appointments/:id/encounter`. Scheduling holds the organization mutation lock and moves the appointment to `in_progress`. EMR creates one encounter, copies the visit mode and creates the first SOAP draft in the same transaction. A pending patient returns `422 PATIENT_NOT_VERIFIED`. PostgreSQL enforces the verified-patient rule and the one-encounter-per-appointment constraint.

Appointment completion and `POST /encounters/:id/close` use the same scheduling service operation. The in-transaction `appointment.completed` handler requires a signed SOAP version and returns `409 ENCOUNTER_NOT_SIGNED` when there is no encounter, no signed note, or a newer draft awaiting signature. Completion closes the encounter and appointment atomically. Corrections after closure can be recorded as signed amendments. Cancelling and marking no-show retain their scheduling transition rules.

If a patient leaves after the visit starts, the assigned doctor records the early departure in a short SOAP note, signs it, and completes the visit.

Signing a prescription requires an open encounter. A sign request after closure returns `409 ENCOUNTER_CLOSED`. A draft still on a closed encounter can be cancelled. An already signed active prescription retains its completion and cancellation transitions.

An open encounter blocks removal of the doctor's branch role. The `staff.role_changed` subscriber reads through `context.tx` and returns the existing `DOCTOR_HAS_SCHEDULE` conflict, rolling back role changes.

SOAP `version` identifies the retained note version. Each draft edit increments `draft_revision`. The API uses both integers in a quoted `If-Match` ETag, including for signing, so two tabs cannot overwrite or sign an unseen revision. The highest signed version is the current note. A separate draft may contain a correction awaiting signature.

- [Encounter service](../../apps/api/src/modules/emr/encounter.service.ts)
- [Appointment service](../../apps/api/src/modules/scheduling/appointment.service.ts)
- [HTTP evidence](../../apps/api/test/http/m3a-emr.e2e.spec.ts)
