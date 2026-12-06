# Implementation status

This page is the current implementation record. The [Development Roadmap implementation status](DEVELOPMENT_ROADMAP.md#implementation-status) is frozen at 2026-11-21.

The M1 snapshot covers `8142e4545835f62728ea334aff0e31bed5e6bdc4`. On 2026-11-29, local `pnpm test` passed 519 API tests in 34 files and 9 web tests in 3 files. These results cover the local evidence below. CI URLs are placeholders and the live browser steps were not run locally.

- **Verified** means the cited check ran and passed in this session.
- **Implemented-unverified** means the code exists and one or more checks still need an observed result.
- **Partial** means some requirements are implemented or the code differs from the approved scope.
- **Missing** means the required implementation is absent.

| Item                                                | Status                 | Evidence and remaining verification                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | CI run         |
| --------------------------------------------------- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| M0 foundations                                      | Verified               | Local tests passed for health responses and startup diagnostics, database roles, migrations and transaction-local RLS, and the pg-boss worker harness. This verifies local foundations. [health.e2e.spec.ts:34](../apps/api/test/http/health.e2e.spec.ts#L34), [startup-failure.spec.ts:7](../apps/api/test/unit/startup-failure.spec.ts#L7), [foundations.int.spec.ts:137](../apps/api/test/db/foundations.int.spec.ts#L137), [roles.int.spec.ts:54](../apps/api/test/db/roles.int.spec.ts#L54), [worker.int.spec.ts:67](../apps/api/test/db/worker.int.spec.ts#L67)                                                                                                                                     | `<CI run URL>` |
| M1a database and security foundation                | Verified               | Local suites passed for M1 schema and composite constraints, forced RLS and fail-closed reads, append-only audit, and the 0003 rollback and privilege checks. [m1a.int.spec.ts:110](../apps/api/test/db/m1a.int.spec.ts#L110), [m1a.int.spec.ts:184](../apps/api/test/db/m1a.int.spec.ts#L184), [m1a.int.spec.ts:289](../apps/api/test/db/m1a.int.spec.ts#L289), [m1a.int.spec.ts:613](../apps/api/test/db/m1a.int.spec.ts#L613)                                                                                                                                                                                                                                                                          | `<CI run URL>` |
| M1b slice 1 · Identity and sessions                 | Verified               | Local HTTP tests passed for cookie and session behavior, lockout and CSRF, password reset, verification token redemption, and invitation consumption and matching-session checks. Verify-email issuance is deferred under the baseline. [auth.e2e.spec.ts:258](../apps/api/test/http/auth.e2e.spec.ts#L258), [auth.e2e.spec.ts:442](../apps/api/test/http/auth.e2e.spec.ts#L442), [auth.e2e.spec.ts:508](../apps/api/test/http/auth.e2e.spec.ts#L508), [auth.e2e.spec.ts:612](../apps/api/test/http/auth.e2e.spec.ts#L612), [ARCHITECTURE §12.3](ARCHITECTURE.md#123-security-risks-to-watch)                                                                                                             | `<CI run URL>` |
| M1b slice 2 · Tenancy, provisioning and access core | Verified               | Local suites passed for provisioning, member and role mutations, ownership transfer, invitations, audit reads and platform admin bootstrap. [auth.e2e.spec.ts:1008](../apps/api/test/http/auth.e2e.spec.ts#L1008), [auth.e2e.spec.ts:1377](../apps/api/test/http/auth.e2e.spec.ts#L1377), [tenancy-slice2-review.e2e.spec.ts:1776](../apps/api/test/http/tenancy-slice2-review.e2e.spec.ts#L1776), [admin-bootstrap.int.spec.ts:85](../apps/api/test/db/admin-bootstrap.int.spec.ts#L85)                                                                                                                                                                                                                  | `<CI run URL>` |
| M1b slice 3 · RBAC and tenant-route coverage        | Partial                | The permission matrix, route enumeration, cross-tenant and out-of-branch checks passed locally. **Own scope is Partial** because `ownsResource` exists and has no production caller. [route-coverage.e2e.spec.ts:92](../apps/api/test/http/route-coverage.e2e.spec.ts#L92), [tenancy-slice2-review.e2e.spec.ts:1589](../apps/api/test/http/tenancy-slice2-review.e2e.spec.ts#L1589), [tenancy-slice2-review.e2e.spec.ts:1708](../apps/api/test/http/tenancy-slice2-review.e2e.spec.ts#L1708), [access.ts:33](../apps/api/src/core/access/access.ts#L33)                                                                                                                                                   | `<CI run URL>` |
| M1b slice 4 · Administration UI and WF-1            | Implemented-unverified | M1 administration screens and navigation are present. Local web and UI unit tests passed. The WF-1 browser workflow is part of `compose-smoke` and still needs a CI result recorded here. [members.tsx](../apps/web/src/features/m1/members.tsx), [permissions.ts](../apps/web/src/features/m1/permissions.ts), [submit-guard.spec.tsx:27](../apps/web/test/unit/submit-guard.spec.tsx#L27), [ci.yml:151](../.github/workflows/ci.yml#L151)                                                                                                                                                                                                                                                               | `<CI run URL>` |
| M1 post-audit round · Local checks                  | Verified               | API audit and regression tests passed for pool handling, invitation revocation, headers, validation, safe logs, status codes and time-zone normalization. Local web tests passed for duplicate-submit guards and audit timestamp labels. [m1-audit.e2e.spec.ts:112](../apps/api/test/audit/m1-audit.e2e.spec.ts#L112), [m1-post-audit-review.e2e.spec.ts:339](../apps/api/test/http/m1-post-audit-review.e2e.spec.ts#L339), [tenancy-slice2-review.e2e.spec.ts:1035](../apps/api/test/http/tenancy-slice2-review.e2e.spec.ts#L1035), [auth-submit-guard.spec.tsx:35](../apps/web/test/unit/auth-submit-guard.spec.tsx#L35), [audit-timestamp.spec.ts:4](../apps/web/test/unit/audit-timestamp.spec.ts#L4) | `<CI run URL>` |
| M1 post-audit round · Live browser checks           | Implemented-unverified | CI runs WF-1 and then runs the Playwright auth-form and security-header specs. Record the observed CI outcome before marking this row Verified. [ci.yml:151](../.github/workflows/ci.yml#L151), [security-headers.spec.ts:19](../apps/web/test/audit/security-headers.spec.ts#L19), [auth-form-security.spec.ts:319](../apps/web/test/auth-form-security.spec.ts#L319)                                                                                                                                                                                                                                                                                                                                    | `<CI run URL>` |
| M2a · Backend                                       | Verified               | Local tests passed for migration 0004 up/down/up, role-driven doctor profiles, patient registry and insurance APIs, including tenant isolation, RBAC, privacy, and the pooled-threshold regression. pnpm test passed 565 API tests in 40 files and 9 web tests in 3 files. `commit: ab22cf47b079f597182ce7c122104d0bb78cfcb6`. [M2a database tests](../apps/api/test/db/m2a.int.spec.ts), [Doctor tests](../apps/api/test/http/m2a-doctors.e2e.spec.ts), [Patient tests](../apps/api/test/http/m2a-patients.e2e.spec.ts)                                                                                                                                                                                  |                |
| M2a web                                             | Implemented-unverified | Patient search, registration, profiles and verification queue, plus the doctor directory and profile editor. The local web suite passed 53 tests in 6 files, covering registry workflows, role scopes, field-level validation, browser data handling and query-cache clearing on session expiry. The live browser checklist remains pending. [Web tests](../apps/web/test/unit/m2a-workflows.spec.tsx)                                                                                                                                                                                                                                                                                                    |                |
| UI foundation · Part A                              | Verified               | Local build, lint, formatting, typecheck, dependency boundaries, production audit and the full test suite passed. Chromium verified focus, Escape and keyboard selection. The built app passed the 360 px auth and 1024 px staff checks, 20 auth security tests and seven web-facing header tests. CI still covers WF-1 and the API proxy header cases. [D36](adr/D36-ui-stack.md), [Keyboard tests](../apps/web/test/unit/ui-accessibility.spec.tsx)                                                                                                                                                                                                                                                     | `<CI run URL>` |

### UI foundation · Part B

- **Verified** for the M2a registry and doctor screens, including the shared components, initial patient search, loading states, demographic controls, access feedback and session-cache clearing. Local browser coverage exercises keyboard selection, focus return and double submission. The owner visual checklist is pending. [Web tests](../apps/web/test/unit/ui-accessibility.spec.tsx)
- **Verified** for the 0003 sequence-grant round trip in ten consecutive isolated runs. Scratch cleanup waits for PostgreSQL to remove the test connections before dropping the database. [Migration test](../apps/api/test/db/m1a.independent.int.spec.ts)
- **Verified** for the Part B review fixes. Dial codes are validated against the options, and unrecognized saved numbers require re-entry. Editing preserves separate drafts for Indian states and free-text regions. Chromium verifies duplicate warning details, the deactivation picker, and page-level feedback for M1 read denials. [Phone tests](../apps/web/test/unit/demographic-options.spec.ts), [Chromium tests](../apps/web/test/unit/ui-accessibility.spec.tsx)

### M2b · Availability and slot preview

- **Verified** for migration 0005 up/down/up, forced RLS, grants and catalog restoration, weekly template replacement, exception CRUD, slot expansion, and role-removal rollback. The D25 sweep passed all 89 tests with the six new route scenarios. The slot tests cover Kolkata and both DST changes for London, New York, and Sydney. [Migration](../apps/api/test/db/m2b.int.spec.ts), [Availability HTTP tests](../apps/api/test/http/m2b-availability.e2e.spec.ts), [Slot tests](../apps/api/test/unit/slot-engine.spec.ts)
- **Verified** for fixed role ordering and the doctor profile availability editor. The auth e2e suite passed ten consecutive runs with 34 tests each. Chromium passed the weekly-hours submission guard and overlap message, keyboard confirmation for deletion, leave and extra hours, London date grouping, and doctor self-editing. [Role-order test](../apps/api/test/http/m2b-availability.e2e.spec.ts), [Chromium tests](../apps/web/test/unit/ui-accessibility.spec.tsx)
- **Verified** for both full local `pnpm test` runs, each with 587 API tests in 43 files and 91 web tests in 10 files. Local lint, formatting, typecheck, dependency boundaries, build, and production audit passed. The second OpenAPI and client generation matched the first. `commit: <to be filled>`.
- **Verified** after the M2b review. Both full local `pnpm test` runs passed 592 API tests in 43 files and 93 web tests in 10 files. Both London gap tests failed with gap skipping disabled and passed after the slot engine was restored byte for byte. HTTP and Chromium checks passed for scoped branch IDs, the branch-local effective-date bound, and the secondary-read fallback. Lint, formatting, typecheck, dependency boundaries, and build passed. The generated OpenAPI includes `EFFECTIVE_DATE_IN_PAST`, and the second generation matched both artifacts. [DST tests](../apps/api/test/unit/slot-engine.spec.ts), [HTTP tests](../apps/api/test/http/m2b-availability.e2e.spec.ts), [Chromium tests](../apps/web/test/unit/ui-accessibility.spec.tsx)

- **Verified** after the D39 owner review. The D25 sweep and HTTP tests passed for profile field grants, scoped availability writes and 404s for the platform-only account. Chromium passed the weekly editor, exception default and compact preview checks. Migrations 0005 and 0006 passed up/down/up, and 0006 canonicalized all eight aliases in both tables. Both local `pnpm test` runs passed 593 API tests in 43 files and 95 web tests in 10 files. Lint, formatting, typecheck, dependency boundaries and build passed. The second OpenAPI and client generation matched the first. [D39](adr/D39-doctor-self-service.md), [D25 sweep](../apps/api/test/http/tenancy-slice2-review.e2e.spec.ts), [Migration tests](../apps/api/test/db/m2b.int.spec.ts), [Chromium tests](../apps/web/test/unit/ui-accessibility.spec.tsx)

### M2c · Appointments and booking

- **Verified** for migration 0007 up/down/up. Down restored the 0006 catalog and grants. Reapplying 0007 reproduced the same catalog. PostgreSQL exercised both exclusion constraints, forced RLS, cross-tenant foreign keys, and worker grant restrictions. [Migration tests](../apps/api/test/db/m2c.int.spec.ts)
- **Verified** for staff booking, idempotent replay, appointment state changes, London DST series, outbox contents, doctor role-removal protection, and the D25 authorization sweep. [HTTP tests](../apps/api/test/http/m2c-appointments.e2e.spec.ts) · [D25 sweep](../apps/api/test/http/tenancy-slice2-review.e2e.spec.ts)
- **Verified** in five consecutive 20-request collision trials. Each trial committed one booking and returned nineteen `SLOT_TAKEN` conflicts. [Concurrency test](../apps/api/test/http/m2c-appointments.e2e.spec.ts)
- **Verified** in Chromium for key reuse on retry, slot refresh on collision, conflicting series dates, a colleague's redacted appointment, and single-request check-in from Today. The owner browser checklist remains pending. [Chromium tests](../apps/web/test/unit/ui-accessibility.spec.tsx)
- **Verified** in both full local `pnpm test` runs, each with 607 API tests across 45 files and 101 web tests across 10 files. Lint, formatting, typecheck, dependency boundaries, and build passed. Both OpenAPI and client artifacts matched on the second generation. The production dependency audit requires registry access and was outside the local-only verification scope.

### M2c · Review fixes

- **Verified** for direct PostgreSQL overlap rejection, exact slot-start validation for booking and rescheduling, one confirmation per series, the past-start cutoff, active-visit role-removal protection, and null storage for blank reasons. Both spot-reverts failed as intended, and both source files were restored with matching SHA-256 hashes. [Appointment tests](../apps/api/test/http/m2c-appointments.e2e.spec.ts)
- **Verified** in Chromium for the current `If-Match` version, the inline past-start error, and Today using Kolkata's date while the browser remains on the previous UTC date. All nine Opus probes passed with the authorized R5 and R7 updates. [Chromium tests](../apps/web/test/unit/ui-accessibility.spec.tsx) · [Opus probes](../apps/api/test/http/m2c-review.e2e.spec.ts)
- **Verified** in both full `pnpm test` runs, each with 627 API tests across 46 files and 104 web tests across 10 files. Lint, formatting, typecheck, dependency boundaries, and build passed. The second OpenAPI and client generation matched the first byte-for-byte.

### M2d · Reminder worker and Today

- **Verified** for migration `0008_m2d_notification_worker` up/down/up, W1 worker isolation and grants, W2 tenant mismatch auditing, and W4 concurrent claims. Ten PostgreSQL tests passed, covering registered pg-boss cron dispatch, branch-local email rendering, ID-only delivery jobs, stale claims, three-attempt retry, rescheduling, and one cancellation email per series. [Migration](../apps/api/migrations/0008_m2d_notification_worker.up.sql) · [Integration tests](../apps/api/test/db/m2d-notifications.int.spec.ts)
- **Verified** in Chromium for staff landing routes, Today action scope and refresh after check-in and completion, and the accessible disabled booking descriptions. The web suite passed 111 tests across 10 files. [Chromium tests](../apps/web/test/unit/ui-accessibility.spec.tsx)
- **Verified** for API regression coverage across two runs. The full run passed 635 of 637 API tests. The two failures came from the 0007 suite loaded before its fixture was pinned. Both passed on the pinned rerun.
- **Verified** for lint, formatting, typecheck, dependency boundaries, the production build, clean OpenAPI and client regeneration, and `git diff --check`.
- **Implemented-unverified** for WF-2 until the owner's PR passes `compose-smoke`. CI exercises receptionist registration, six weekly bookings including conflict rejection, rescheduling, check-in, doctor completion from Today, and the series confirmation in Mailpit. [Workflow](../.github/workflows/ci.yml#L162) · [Playwright](../apps/web/test/wf2-compose-smoke.spec.ts)

#### Spot-reverts

- W4 without `SKIP LOCKED` exited 1 with `canceling statement due to statement timeout`. Original and restored SHA-256 `8636dd78e93c5994263c20d9a20a19ea2d732fa2f5d7be8357425c6a41a8600e`. Mutated SHA-256 `00b523e13d98b76f83dbdddaebfd9954b0b094e16110cfbf598fb40cad456b51f`. [Claim query](../apps/api/src/modules/notifications/notification-worker.ts#L50)
- W2 with the missing-entity branch bypassed exited 1 because the two expected audit rows were absent. Original and restored SHA-256 `cb64b1f593e9e92df81936bad24c1a4c5a839e3133cf0a7d7a9fdb62513b0add`. Mutated SHA-256 `2fe7eda72ca110973633cdaf2c9bae77dc442b44d7ccd15705b4cb92ac671627`. [Tenant check](../apps/api/src/modules/notifications/notification-delivery.ts)

#### Existing test changes

- The M2c schema test used the full migration directory for up/down/up. It now uses a fixture pinned through 0007 so it can still compare the 0006 and 0007 catalogs and grants after adding 0008. The shared harness builds that fixture from the existing migration prefixes. [m2c.int.spec.ts:50](../apps/api/test/db/m2c.int.spec.ts#L50) · [harness.ts:38](../apps/api/test/db/harness.ts#L38)
- The near-term booking's exact expected template list gained `appointment.reminder_24h` after `appointment.confirmation`. [m2c-appointments.e2e.spec.ts:537](../apps/api/test/http/m2c-appointments.e2e.spec.ts#L537)
- The doctor's exact navigation expectation gained `Today` after `Dashboard`. [m2a-review.spec.tsx:364](../apps/web/test/unit/m2a-review.spec.tsx#L364)
- The Today check-in assertion now looks for the exact `Checked in` badge. It previously queried `Fixture Doctor · Checked in` as combined text. [ui-accessibility.spec.tsx:321](../apps/web/test/unit/ui-accessibility.spec.tsx#L321)
- The Chromium fixture previously mounted the workspace for all non-root paths. It now mounts `Account` for `/app` to let the new landing tests run. [ui-accessibility-fixture.tsx:104](../apps/web/test/unit/ui-accessibility-fixture.tsx#L104)
- WF-1 previously expected the clinic root URL and `WF1 Clinic` heading for every invitation. Doctor and receptionist now expect `/today` and the `Today` heading. The receptionist's post-reset login also expects `/today`. Both use the original matchers. [Invitation assertions](../scripts/wf1-compose-smoke.mjs#L145) · [Reset assertion](../scripts/wf1-compose-smoke.mjs#L335)

#### Owner browser checks

1. Sign in as receptionist, doctor, and owner in separate sessions. Verify landing routes, including the Dashboard for an owner or admin who also has a scheduling role.
2. Switch branches on Today. Verify branch-local dates, doctor groups, chronological rows, and status badges.
3. Confirm and check in as receptionist, mark an eligible appointment no-show, then complete a checked-in appointment as the assigned doctor. Verify immediate refresh and the absence of actions on another doctor's appointments.
4. Leave Today visible in one session while changing an appointment in another. Verify that the first session refreshes within one poll interval.
5. Open booking with a screen reader. Verify that selecting a patient changes the submit description from `Select a patient` to `Select a time`.
6. Review the owner's PR `compose-smoke` result for the six-occurrence series, conflict list, and Mailpit delivery.

#### Files changed

- Worker wiring and SMTP settings. [worker.module.ts](../apps/api/src/worker.module.ts) · [jobs.module.ts](../apps/api/src/core/jobs/jobs.module.ts) · [config.ts](../apps/api/src/core/config/config.ts) · [auth-mailer.ts](../apps/api/src/modules/notifications/auth-mailer.ts) · [docker-compose.yml](../docker-compose.yml)
- Claims, delivery, and rendering. [notification-worker.ts](../apps/api/src/modules/notifications/notification-worker.ts) · [notification-delivery.ts](../apps/api/src/modules/notifications/notification-delivery.ts) · [appointment-mail.ts](../apps/api/src/modules/notifications/appointment-mail.ts)
- Grants and appointment lifecycle. [Migration up](../apps/api/migrations/0008_m2d_notification_worker.up.sql) · [Migration down](../apps/api/migrations/0008_m2d_notification_worker.down.sql) · [m2c.ts](../apps/api/src/core/db/schema/m2c.ts) · [Events](../apps/api/src/core/events/index.ts) · [appointment.service.ts](../apps/api/src/modules/scheduling/appointment.service.ts) · [appointment-outbox.ts](../apps/api/src/modules/notifications/appointment-outbox.ts)
- Landing routes and appointments. [account.tsx](../apps/web/src/components/auth/account.tsx) · [permissions.ts](../apps/web/src/features/m1/permissions.ts) · [calendar.tsx](../apps/web/src/features/appointments/calendar.tsx) · [appointment-data.ts](../apps/web/src/features/appointments/appointment-data.ts) · [appointment-drawer.tsx](../apps/web/src/features/appointments/appointment-drawer.tsx) · [booking-dialog.tsx](../apps/web/src/features/appointments/booking-dialog.tsx)
- Verification. [M2d integration suite](../apps/api/test/db/m2d-notifications.int.spec.ts) · [M2c migration test](../apps/api/test/db/m2c.int.spec.ts) · [Database harness](../apps/api/test/db/harness.ts) · [M2c HTTP tests](../apps/api/test/http/m2c-appointments.e2e.spec.ts) · [Navigation tests](../apps/web/test/unit/m2a-review.spec.tsx) · [Chromium tests](../apps/web/test/unit/ui-accessibility.spec.tsx) · [Chromium fixture](../apps/web/test/unit/ui-accessibility-fixture.tsx) · [WF-1](../scripts/wf1-compose-smoke.mjs) · [WF-2](../apps/web/test/wf2-compose-smoke.spec.ts) · [TypeScript config](../apps/web/tsconfig.json) · [CI](../.github/workflows/ci.yml)
- M2d notes. [AS_BUILT.md](AS_BUILT.md) · [BACKLOG.md](BACKLOG.md) · [LOCAL_DEV_NOTES.md](LOCAL_DEV_NOTES.md) · [STATUS.md](STATUS.md)

### M2d · Opus review fixes

- **Verified** for the R6 attempt cap. Each expired lease consumes one attempt. After three audited attempts, discovery retires the stale notification in its tenant with `NOTIFICATION_LEASE_EXPIRED` and leaves subsequent cycles idle. [R6](../apps/api/test/http/m2d-review.e2e.spec.ts#L266)
- **Verified** for the web suite. All 112 tests passed, including the doctor and owner Dashboard landing and the receptionist-only Today landing. [Chromium tests](../apps/web/test/unit/ui-accessibility.spec.tsx#L328)
- **Verified** for lint, formatting, typecheck, dependency boundaries, build, and `git diff --check`. OpenAPI and client regeneration produced no diff.
- **Partial** for `pnpm test`. The API passed 638 of 644 tests across 48 files, including R6 and the registered cron dispatch test. The six failures were the protected R1–R5 and R7 probes, which depend on an immediate near-term reminder. R1 also expects zero attempts after a stale reclaim. The API failures stopped the root command before web tests, and the separate full web run passed. [Opus probes](../apps/api/test/http/m2d-review.e2e.spec.ts#L155)
- **Implemented-unverified** for live WF-2. Playwright discovers one case. Its doctor completes from Today, its Mailpit check reads the series confirmation, and failures retain their original cause. The fixture chooses a branch time zone that keeps both slots on the current local date. [WF-2](../apps/web/test/wf2-compose-smoke.spec.ts)

#### R6 spot-revert

- Removing the discovery filter exited 1 at the exhausted pending row assertion. R6 expected zero claims and received one. Original and restored SHA-256 `71e8678940925b6a93654f82a58b5e1332f0ed8f8ea83c64f6611e1b6ef32420`. Mutated SHA-256 `b20c067a02954a1beb993a5b3102614e8dc3940f7ade2f5ce1ac675c101fa845`. [Filter](../apps/api/src/modules/notifications/notification-worker.ts#L60) · [Assertion](../apps/api/test/http/m2d-review.e2e.spec.ts#L288)

#### Test changes

- R6 changed at line 266. The rest of Opus's file matched its original bytes. [R6](../apps/api/test/http/m2d-review.e2e.spec.ts#L266)
- The M2c near-term booking assertion previously expected confirmation and reminder. Its original exact assertion now expects confirmation alone. [M2c test](../apps/api/test/http/m2c-appointments.e2e.spec.ts#L537)
- The M2d stale lease test now checks that a successful reclaim records one attempt. The reschedule test previously used immediate reminder times. Its earlier clock now exercises future reminders and preserves the replacement and series cancellation checks. [Stale lease](../apps/api/test/db/m2d-notifications.int.spec.ts#L294) · [Reschedule](../apps/api/test/db/m2d-notifications.int.spec.ts#L334)
- The Chromium account fixture previously accepted a single role. It now accepts additional roles for the new doctor and owner Dashboard test. The existing receptionist-only Today case still runs. [Account fixture](../apps/web/test/unit/ui-accessibility.spec.tsx#L90) · [Landing tests](../apps/web/test/unit/ui-accessibility.spec.tsx#L328)
- WF-2 previously checked a reminder alongside the series confirmation, completed from Calendar, and replaced the caught failure. It now checks the series confirmation, completes using the Today row, and rethrows with `cause`. [WF-2](../apps/web/test/wf2-compose-smoke.spec.ts#L339)

```diff
@@ apps/api/test/http/m2d-review.e2e.spec.ts:266 @@
-  it('R6 FINDING: an unrenderable row is reclaimed every lease forever with no attempt cap', async () => {
+  it('R6 an unrenderable row fails after three attempts and exhausted rows stay out of discovery', async () => {
     const id = await seedRaw('appointment.unknown_template');
     const { adminPool } = http.harness;
-    for (let cycle = 1; cycle <= 4; cycle++) {
-      expect(await workers[0].discover()).toBe(1);
-      await drain();
-      await adminPool.query(`UPDATE notifications SET sent_at = now() - interval '6 minutes'`);
+    expect(await workers[0].discover()).toBe(1);
+    for (let cycle = 1; cycle <= 3; cycle++) {
+      expect(await drain()).toBe(1);
+      await adminPool.query(
+        `UPDATE notifications SET sent_at = now() - interval '6 minutes' WHERE id = $1`,
+        [id],
+      );
+      expect(await workers[0].discover()).toBe(cycle < 3 ? 1 : 0);
     }
-    expect(await rows()).toMatchObject([{ status: 'sending', attempts: 0 }]);
+    expect(await rows()).toMatchObject([
+      { status: 'failed', attempts: 3, last_error: 'NOTIFICATION_LEASE_EXPIRED' },
+    ]);
+
+    // An exhausted row in a discoverable status must also be excluded by the attempt cap.
+    const exhaustedPending = await seedRaw('appointment.unknown_template');
+    await adminPool.query('UPDATE notifications SET attempts = 3 WHERE id = $1', [
+      exhaustedPending,
+    ]);
+    for (let cycle = 0; cycle < 2; cycle++) {
+      expect(await workers[1].discover()).toBe(0);
+      expect(await drain(1)).toBe(0);
+    }
     const audits = await adminPool.query(
       `SELECT count(*)::int AS n FROM audit_logs WHERE action = 'job.tenant_mismatch' AND resource_id = $1`,
       [id],
     );
-    expect(audits.rows[0].n).toBe(4);
+    expect(audits.rows[0].n).toBe(3);
     expect(sendMail).not.toHaveBeenCalled();
```

See [AS_BUILT.md](AS_BUILT.md) for differences from the baseline and [BACKLOG.md](BACKLOG.md) for deferred work and residuals.
