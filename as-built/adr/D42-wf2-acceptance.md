# D42 · WF-2 acceptance evidence

Accepted 2026-12-07. Amends DEVELOPMENT_ROADMAP §0.1 for WF-2.

The Compose CI browser workflow confirms SMTP delivery by checking the weekly series confirmation in Mailpit. It also registers a near-identical patient, acknowledges the duplicate warning, and races two bookings for one doctor slot. One request succeeds with HTTP 201 and the other receives HTTP 409 `SLOT_TAKEN`.

The PostgreSQL and pg-boss integration suite verifies reminder delivery and the reminder template. The browser workflow uses a near-term appointment to exercise check-in and completion. D41's future-only reminder eligibility still applies.

- [WF-2 Playwright workflow](../../apps/web/test/wf2-compose-smoke.spec.ts)
- [Notification integration suite](../../apps/api/test/db/m2d-notifications.int.spec.ts)
