# D43 · Notification delivery

Accepted 2026-12-07. Amends ARCHITECTURE §3.7 and DATABASE_DESIGN §11.3 for M2 delivery.

Delivery has a three-attempt cap. SMTP failures back off before retry, and reclaiming an expired lease consumes an attempt. Discovery uses the context-free worker policies. Its SELECT policy covers pending or sending rows scheduled through one minute ahead, and its UPDATE policy keeps rows in pending or sending. Terminal updates run inside the row's tenant transaction. The worker database grants keep their existing scope.

At delivery, a 24-hour reminder for an inactive patient is closed as `cancelled` with `last_error = 'PATIENT_INACTIVE'`. The worker checks successful `patient.deactivated` and `patient.marked_duplicate` events in its tenant. Both supported transitions to inactive write those events in the patient update transaction. Legacy events remain readable through the audited patient resource ID. Any future reactivation or new path to inactive status must account for reminder eligibility.

D41's enqueue rule still applies. A reminder is queued only if its scheduled delivery time is in the future. Deactivation leaves queued rows pending until delivery processes them.

- [Worker policies](../../apps/api/migrations/0008_m2d_notification_worker.up.sql)
- [Worker delivery](../../apps/api/src/modules/notifications/notification-delivery.ts)

## Amended 2026-12-07 · API-side reminder cancellation

Deactivation and duplicate marking cancel a patient's pending and claimed 24-hour reminders in the same tenant transaction as the status change. The outbox handler matches reminders through their appointments and records `cancelled`, `PATIENT_INACTIVE`, and a cleared claim timestamp. A queued delivery rechecks its claim before SMTP, as it does for D41 cancellation. Confirmation, reschedule, and cancellation notices retain their existing delivery behavior.

This supersedes the delivery-time audit lookup above. Delivery uses the notification's claim state, and the audit events continue recording the status change. D41's reminder eligibility still applies.

- [Patient transition](../../apps/api/src/modules/patients/patient.service.ts)
- [Outbox cancellation](../../apps/api/src/modules/notifications/appointment-outbox.ts)

## Amendment · 2026-12-22

[D67](D67-inactive-charts.md) changes both deactivation and duplicate marking. Future scheduled and confirmed appointments are cancelled through scheduling. Pending reminders end as cancelled with `PATIENT_INACTIVE`. The ordinary D41 cancellation notice still queues and D55 handles the room after commit.
