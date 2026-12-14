# D54 · Video visit lifecycle

Amends [D45](D45-encounter-lifecycle.md). The assigned doctor starts a scheduled or confirmed video appointment during the join window. Scheduling moves the appointment to `in_progress` and the video session to `live` in the transaction that creates the video encounter and first SOAP draft. The existing verified-patient check and signed-note completion rule apply.

Migration 0011 gives active video appointments a session. A legacy video booking that already reached `checked_in` before M4 can start during its window. New video bookings use the consultation room without desk check-in. In-person appointments follow D45.

[Appointment service](../../apps/api/src/modules/scheduling/appointment.service.ts) · [Encounter service](../../apps/api/src/modules/emr/encounter.service.ts)
