# Implementation status

This page is the current implementation record. The [Development Roadmap implementation status](../docs/DEVELOPMENT_ROADMAP.md#implementation-status) is frozen at 2026-11-21.

The M1 snapshot covers `8142e4545835f62728ea334aff0e31bed5e6bdc4`. On 2026-11-29, local `pnpm test` passed 519 API tests in 34 files and 9 web tests in 3 files. These results cover the local evidence below. The snapshot did not include local browser steps. Later local checks are recorded below. The owner has not supplied the PR #24 run URL for M0–M6. Attribute it only to checks that run covers.

- **Verified** means the cited check ran and passed in this session.
- **Implemented-unverified** means the code exists and one or more checks still need an observed result.
- **Partial** means some requirements are implemented or the code differs from the approved scope.
- **Missing** means the required implementation is absent.

| Item                                                | Status                 | Evidence and remaining verification                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | CI run                 |
| --------------------------------------------------- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| M0 foundations                                      | Verified               | Local tests passed for health responses and startup diagnostics, database roles, migrations and transaction-local RLS, and the pg-boss worker harness. This verifies local foundations. [health.e2e.spec.ts:34](../apps/api/test/http/health.e2e.spec.ts#L34), [startup-failure.spec.ts:7](../apps/api/test/unit/startup-failure.spec.ts#L7), [foundations.int.spec.ts:137](../apps/api/test/db/foundations.int.spec.ts#L137), [roles.int.spec.ts:54](../apps/api/test/db/roles.int.spec.ts#L54), [worker.int.spec.ts:67](../apps/api/test/db/worker.int.spec.ts#L67)                                                                                                                                     | Pending owner evidence |
| M1a database and security foundation                | Verified               | Local suites passed for M1 schema and composite constraints, forced RLS and fail-closed reads, append-only audit, and the 0003 rollback and privilege checks. [m1a.int.spec.ts:110](../apps/api/test/db/m1a.int.spec.ts#L110), [m1a.int.spec.ts:184](../apps/api/test/db/m1a.int.spec.ts#L184), [m1a.int.spec.ts:289](../apps/api/test/db/m1a.int.spec.ts#L289), [m1a.int.spec.ts:613](../apps/api/test/db/m1a.int.spec.ts#L613)                                                                                                                                                                                                                                                                          | Pending owner evidence |
| M1b slice 1 · Identity and sessions                 | Verified               | Local HTTP tests passed for cookie and session behavior, lockout and CSRF, password reset, verification token redemption, and invitation consumption and matching-session checks. Verify-email issuance is deferred under the baseline. [auth.e2e.spec.ts:258](../apps/api/test/http/auth.e2e.spec.ts#L258), [auth.e2e.spec.ts:442](../apps/api/test/http/auth.e2e.spec.ts#L442), [auth.e2e.spec.ts:508](../apps/api/test/http/auth.e2e.spec.ts#L508), [auth.e2e.spec.ts:612](../apps/api/test/http/auth.e2e.spec.ts#L612), [ARCHITECTURE §12.3](../docs/ARCHITECTURE.md#123-security-risks-to-watch)                                                                                                     | Pending owner evidence |
| M1b slice 2 · Tenancy, provisioning and access core | Verified               | Local suites passed for provisioning, member and role mutations, ownership transfer, invitations, audit reads and platform admin bootstrap. [auth.e2e.spec.ts:1008](../apps/api/test/http/auth.e2e.spec.ts#L1008), [auth.e2e.spec.ts:1377](../apps/api/test/http/auth.e2e.spec.ts#L1377), [tenancy-slice2-review.e2e.spec.ts:1776](../apps/api/test/http/tenancy-slice2-review.e2e.spec.ts#L1776), [admin-bootstrap.int.spec.ts:85](../apps/api/test/db/admin-bootstrap.int.spec.ts#L85)                                                                                                                                                                                                                  | Pending owner evidence |
| M1b slice 3 · RBAC and tenant-route coverage        | Verified               | The permission matrix, route enumeration, cross-tenant and out-of-branch checks passed locally. `ownsResource` has production callers in appointment, availability, and doctor profile authorization. [route-coverage.e2e.spec.ts:92](../apps/api/test/http/route-coverage.e2e.spec.ts#L92), [tenancy-slice2-review.e2e.spec.ts:1589](../apps/api/test/http/tenancy-slice2-review.e2e.spec.ts#L1589), [tenancy-slice2-review.e2e.spec.ts:1708](../apps/api/test/http/tenancy-slice2-review.e2e.spec.ts#L1708), [ownsResource](../apps/api/src/core/access/access.ts#L47)                                                                                                                                  | Pending owner evidence |
| M1b slice 4 · Administration UI and WF-1            | Verified               | WF-1 passed on fresh local `clinik-smoke` volumes in the M7 [pre-commit gate](M7_VERIFICATION.md). [members.tsx](../apps/web/src/features/m1/members.tsx), [permissions.ts](../apps/web/src/features/m1/permissions.ts), [submit-guard.spec.tsx:27](../apps/web/test/unit/submit-guard.spec.tsx#L27), [ci.yml:151](../.github/workflows/ci.yml#L151)                                                                                                                                                                                                                                                                                                                                                      | Pending owner evidence |
| M1 post-audit round · Local checks                  | Verified               | API audit and regression tests passed for pool handling, invitation revocation, headers, validation, safe logs, status codes and time-zone normalization. Local web tests passed for duplicate-submit guards and audit timestamp labels. [m1-audit.e2e.spec.ts:112](../apps/api/test/audit/m1-audit.e2e.spec.ts#L112), [m1-post-audit-review.e2e.spec.ts:339](../apps/api/test/http/m1-post-audit-review.e2e.spec.ts#L339), [tenancy-slice2-review.e2e.spec.ts:1035](../apps/api/test/http/tenancy-slice2-review.e2e.spec.ts#L1035), [auth-submit-guard.spec.tsx:35](../apps/web/test/unit/auth-submit-guard.spec.tsx#L35), [audit-timestamp.spec.ts:4](../apps/web/test/unit/audit-timestamp.spec.ts#L4) | Pending owner evidence |
| M1 post-audit round · Live browser checks           | Verified               | WF-1 and all 31 browser auth-form and security-header checks passed locally in the M7 [pre-commit gate](M7_VERIFICATION.md). [ci.yml:151](../.github/workflows/ci.yml#L151), [security-headers.spec.ts:19](../apps/web/test/audit/security-headers.spec.ts#L19), [auth-form-security.spec.ts:319](../apps/web/test/auth-form-security.spec.ts#L319)                                                                                                                                                                                                                                                                                                                                                       | Pending owner evidence |
| M2a · Backend                                       | Verified               | Local tests passed for migration 0004 up/down/up, role-driven doctor profiles, patient registry and insurance APIs, including tenant isolation, RBAC, privacy, and the pooled-threshold regression. pnpm test passed 565 API tests in 40 files and 9 web tests in 3 files. `commit: ab22cf47b079f597182ce7c122104d0bb78cfcb6`. [M2a database tests](../apps/api/test/db/m2a.int.spec.ts), [Doctor tests](../apps/api/test/http/m2a-doctors.e2e.spec.ts), [Patient tests](../apps/api/test/http/m2a-patients.e2e.spec.ts)                                                                                                                                                                                  |                        |
| M2a web                                             | Implemented-unverified | Patient search, registration, profiles and verification queue, plus the doctor directory and profile editor. The local web suite passed 53 tests in 6 files, covering registry workflows, role scopes, field-level validation, browser data handling and query-cache clearing on session expiry. The live browser checklist remains pending. [Web tests](../apps/web/test/unit/m2a-workflows.spec.tsx)                                                                                                                                                                                                                                                                                                    |                        |
| UI foundation · Part A                              | Verified               | Local build, lint, formatting, typecheck, dependency boundaries, production audit and the full test suite passed. Chromium verified focus, Escape and keyboard selection. The built app passed the 360 px auth and 1024 px staff checks, 20 auth security tests and seven web-facing header tests. CI still covers WF-1 and the API proxy header cases. [D36](adr/D36-ui-stack.md), [Keyboard tests](../apps/web/test/unit/ui-accessibility.spec.tsx)                                                                                                                                                                                                                                                     | Pending owner evidence |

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

- W4 without `SKIP LOCKED` exited 1 with `canceling statement due to statement timeout`. Original and restored SHA-256 `8636dd78e93c5994263c20d9a20a19ea2d732fa2f5d7be8357425c6a41a8600e`. Mutated SHA-256 `00b523e13d98b76f83dbdddaebfd9954b0b094e16110cfbf598fb40cad456b51f`. [Claim query](../apps/api/src/modules/notifications/notification-worker.ts#L58)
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

### M2 audit fix round · 2026-12-07

- **Verified** for patient audit links and filtering, the past-first-start series rejection, the exact pg-boss pin, M2a platform-admin hiding, sanitized worker diagnostics, inactive-patient reminder suppression and reschedule notices, including moves inside 24 hours. [API audit probes](../apps/api/test/http/m2-audit.e2e.spec.ts) · [Notification integration suite](../apps/api/test/db/m2d-notifications.int.spec.ts) · [Worker log test](../apps/api/test/unit/notification-logging.spec.ts)
- **Verified** for two complete `pnpm test` runs, each with 656 API tests in 50 files and 114 web tests in 11 files. The second passing run used `VITEST_MAX_WORKERS=4`. M2-R1 through M2-R10 passed without probe changes. An earlier default run had 655 API passes and one failure in the existing M2c 20-way booking collision test. The separate web run for that attempt passed all 114 tests. [Web audit probes](../apps/web/test/unit/m2-audit.spec.tsx) · [M2c collision test](../apps/api/test/http/m2c-review.e2e.spec.ts#L123)
- **Verified** for lint, format, source typecheck, dependency boundaries, production build, repeat OpenAPI and client generation, `git diff --check`, and the offline frozen lockfile check. Repeat generation preserved the two generated files byte for byte. The as-built link check reported `files=23 relativeLinks=643 broken=0 lineAnchorsPastEnd=0`.
- **Implemented-unverified** for live WF-2. Playwright discovered one case with the added duplicate acknowledgement and parallel booking checks. The owner can add the CI result after the Compose browser workflow runs. [D42](adr/D42-wf2-acceptance.md) · [WF-2](../apps/web/test/wf2-compose-smoke.spec.ts)

The remaining owner browser checks cover the reschedule notice and branch-local time in Mailpit, suppression of a due reminder after inactivation, and the two new missing-header messages.

#### Files changed

- API audit and domain writes. [audit-reader.ts](../apps/api/src/core/audit/audit-reader.ts) · [audit-writer.ts](../apps/api/src/core/audit/audit-writer.ts) · [patient.service.ts](../apps/api/src/modules/patients/patient.service.ts) · [insurance.service.ts](../apps/api/src/modules/patients/insurance.service.ts) · [appointment.service.ts](../apps/api/src/modules/scheduling/appointment.service.ts) · [appointment.controller.ts](../apps/api/src/modules/scheduling/appointment.controller.ts)
- Notification rendering, enqueue, delivery, and logging. [appointment-mail.ts](../apps/api/src/modules/notifications/appointment-mail.ts) · [appointment-outbox.ts](../apps/api/src/modules/notifications/appointment-outbox.ts) · [notification-delivery.ts](../apps/api/src/modules/notifications/notification-delivery.ts) · [notification-log.ts](../apps/api/src/modules/notifications/notification-log.ts) · [notification-worker.ts](../apps/api/src/modules/notifications/notification-worker.ts)
- The pg-boss pin, problem messages, and generated contracts. [API manifest](../apps/api/package.json) · [pnpm lockfile](../pnpm-lock.yaml) · [problems.ts](../apps/web/src/lib/api-client/problems.ts) · [OpenAPI](../apps/api/openapi/openapi.json) · [TypeScript client schema](../apps/web/src/lib/api-client/schema.d.ts)
- Tests. [M2d notifications](../apps/api/test/db/m2d-notifications.int.spec.ts) · [M2a route coverage](../apps/api/test/http/m2a-route-coverage.e2e.spec.ts) · [M2c appointments](../apps/api/test/http/m2c-appointments.e2e.spec.ts) · [Worker logging](../apps/api/test/unit/notification-logging.spec.ts) · [WF-2](../apps/web/test/wf2-compose-smoke.spec.ts)
- As-built records. STATUS and the [implementation notes](AS_BUILT.md), [backlog](BACKLOG.md), [local development notes](LOCAL_DEV_NOTES.md), [ADR index](adr/README.md), [D34](adr/D34-doctor-profile-from-role.md), [D40](adr/D40-appointment-booking.md), [D41](adr/D41-appointment-outbox.md), [D42](adr/D42-wf2-acceptance.md), [D43](adr/D43-notification-delivery.md), and [D44](adr/D44-audit-patient-link.md).

#### Spot-revert proofs

Each mutation ran one targeted test and exited 1. The restored bytes matched the original SHA-256 in every case.

| Case                                                               | Failing assertion                                                                      | Original and restored SHA-256                                      | Mutated SHA-256                                                    |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| M2-F1 · omitted patient link from the appointment audit            | M2-R1 patient ID array failed deep equality                                            | `fb2654eff29265d7bef091efc71eb6d466c5c78dd2ebcfb11c401a4c0c1e595e` | `26b5e6fded5c1e7e277c799a072ce96ca217619c270317ac90a00d139949b596` |
| M2-F4 · removed the series future-start check                      | M2-R4 received `SERIES_CONFLICT` in place of HTTP 422 `APPOINTMENT_IN_PAST`            | `fb2654eff29265d7bef091efc71eb6d466c5c78dd2ebcfb11c401a4c0c1e595e` | `7094d82e175d136e1fb51942a657d64530c6b3171c792439b098e24d04b3a67a` |
| OD-2 · skipped the inactive-patient check for reminders            | Expected zero SMTP calls, received one                                                 | `f9d27f520dd84fc37cf52c342e745792c01ed824facb6aac825918c44f03b03a` | `b23ccde0743e79da9e8825c91daf88032a447a371d4a0784c28094dd1b3238b5` |
| OD-3 · removed the reschedule notice                               | Expected confirmation and two versioned reschedule notices, received only confirmation | `66e90d821fa03eaf0517213705dc22669f5f72d61de098f3b8d1a989d301edf8` | `62b6d67165f187ff93eca73a57d6d9ca5d29b27153e0a2d3eca6bb2f3af670c4` |
| M2-F12 · removed `@HideFromPlatformAdmin` from `PatientController` | Expected marker `true`, received `undefined`                                           | `0bb19d6fffee5092759631b080f904d2ca5810c75cf7666be034556902759b04` | `def96bed9c4ebf33b16bcbd7199d213b4feb6d70c4ef3af2409f01aeadca0dc4` |

#### Existing-test changes

- M2a route coverage gained an assertion for the platform-admin hide marker on every M2a controller. Previously this block checked route and permission metadata. [Route test](../apps/api/test/http/m2a-route-coverage.e2e.spec.ts#L43)
- M2c reschedule and cancellation expects five final outbox rows. It previously expected four. [Appointment test](../apps/api/test/http/m2c-appointments.e2e.spec.ts#L503)
- The M2d seed helper accepts a fixture for tests that need its patient ID. It previously created the fixture internally. Two added cases cover a claimed reminder after deactivation and a legacy inactivation audit. [Seed helper](../apps/api/test/db/m2d-notifications.int.spec.ts#L50) · [Inactivation tests](../apps/api/test/db/m2d-notifications.int.spec.ts#L299)
- The M2d series scenario previously expected two reminder rows for the moved occurrence, two pending notices after series cancellation, and the two series email subjects. It now expects the additional reschedule row, three pending notices and a third mail subject. The two series emails still assert every occurrence time. A new scenario checks the exact payload and one versioned notice per near-term move, including the original local time after the next move. [Series test](../apps/api/test/db/m2d-notifications.int.spec.ts#L441) · [Near-term moves](../apps/api/test/db/m2d-notifications.int.spec.ts#L514)
- WF-2 previously registered one patient and created the second-occurrence blocker with a single request. It now acknowledges a visible duplicate warning and uses the successful request from two concurrent bookings as that blocker, while asserting `409 SLOT_TAKEN` for the other request. [WF-2](../apps/web/test/wf2-compose-smoke.spec.ts#L311)

### M2d · Opus review fixes

- **Verified** for the R6 attempt cap. Each expired lease consumes one attempt. After three audited attempts, discovery retires the stale notification in its tenant with `NOTIFICATION_LEASE_EXPIRED` and leaves subsequent cycles idle. [R6](../apps/api/test/http/m2d-review.e2e.spec.ts#L266)
- **Verified** for the web suite. All 112 tests passed, including the Dashboard landing for owners and the Today landing for receptionists and doctors. [Chromium tests](../apps/web/test/unit/ui-accessibility.spec.tsx#L328)
- **Verified** for lint, formatting, typecheck, dependency boundaries, build, and `git diff --check`. OpenAPI and client regeneration produced no diff.
- **Verified** on 2026-12-07 for all seven M2d review probes, the registered cron dispatch, and the notification integration suite. [Opus probes](../apps/api/test/http/m2d-review.e2e.spec.ts#L155) · [Integration suite](../apps/api/test/db/m2d-notifications.int.spec.ts)
- **Implemented-unverified** for live WF-2. Playwright discovers one case. Its doctor completes from Today, its Mailpit check reads the series confirmation, and failures retain their original cause. The fixture chooses a branch time zone that keeps both slots on the current local date. [WF-2](../apps/web/test/wf2-compose-smoke.spec.ts)

#### R6 spot-revert

- Removing the discovery filter exited 1 at the exhausted pending row assertion. R6 expected zero claims and received one. Original and restored SHA-256 `71e8678940925b6a93654f82a58b5e1332f0ed8f8ea83c64f6611e1b6ef32420`. Mutated SHA-256 `b20c067a02954a1beb993a5b3102614e8dc3940f7ade2f5ce1ac675c101fa845`. [Filter](../apps/api/src/modules/notifications/notification-worker.ts#L62) · [Assertion](../apps/api/test/http/m2d-review.e2e.spec.ts#L288)

#### Test changes

- R6 changed at line 266. The rest of Opus's file matched its original bytes. [R6](../apps/api/test/http/m2d-review.e2e.spec.ts#L266)
- The M2c near-term booking assertion previously expected confirmation and reminder. Its original exact assertion now expects confirmation alone. [M2c test](../apps/api/test/http/m2c-appointments.e2e.spec.ts#L537)
- The M2d stale lease test now checks that a successful reclaim records one attempt. The reschedule test previously used immediate reminder times. Its earlier clock now exercises future reminders and preserves the replacement and series cancellation checks. [Stale lease](../apps/api/test/db/m2d-notifications.int.spec.ts#L401) · [Reschedule](../apps/api/test/db/m2d-notifications.int.spec.ts#L441)
- The Chromium account fixture previously accepted a single role. It now accepts additional roles for the new doctor and owner Dashboard test. The existing receptionist-only Today case still runs. [Account fixture](../apps/web/test/unit/ui-accessibility.spec.tsx#L90) · [Landing tests](../apps/web/test/unit/ui-accessibility.spec.tsx#L328)
- WF-2 previously checked a reminder alongside the series confirmation, completed from Calendar, and replaced the caught failure. It now checks the series confirmation, completes using the Today row, and rethrows with `cause`. [WF-2](../apps/web/test/wf2-compose-smoke.spec.ts#L406)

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

### M2 audit rework round 2 · 2026-12-07

- **Verified** for API-side cancellation on both patient inactivation routes. The API cancels pending and claimed reminders in its tenant transaction. The focused suite passed 24 tests, including the original claimed-reminder test, the two new inactivation cases, and template checks for standard and daylight time. [Notification integration suite](../apps/api/test/db/m2d-notifications.int.spec.ts#L299) · [Template test](../apps/api/test/unit/appointment-mail.spec.ts)
- **Verified** for role replacement in 20 consecutive isolated Vitest invocations. Each invocation ran the single test with one Vitest worker. [Role replacement](../apps/api/test/http/auth.e2e.spec.ts#L1293)
- **Verified** for two full `pnpm test` runs with four Vitest workers. Each run passed 659 API tests in 51 files and 114 web tests in 11 files, including M2-R1 through M2-R10.
- **Verified** for the unchanged 20-way booking collision test. The isolated run and both full runs each captured five trials. Every trial returned one HTTP 201 and nineteen HTTP 409 responses with `SLOT_TAKEN`. The temporary diagnostic recorded only trial numbers, status codes, and fixed problem codes. [Collision test](../apps/api/test/http/m2c-review.e2e.spec.ts#L123)
- **Verified** for lint, formatting, source typecheck, dependency boundaries, production build, and `git diff --check`. OpenAPI and client regeneration preserved the pre-rework SHA-256 values for both generated files.

#### Files changed in round 2

- Patient transition and reminder cancellation. [Domain events](../apps/api/src/core/events/index.ts) · [Patient service](../apps/api/src/modules/patients/patient.service.ts) · [Appointment outbox](../apps/api/src/modules/notifications/appointment-outbox.ts)
- Worker delivery and reschedule rendering. [Notification delivery](../apps/api/src/modules/notifications/notification-delivery.ts) · [Appointment mail](../apps/api/src/modules/notifications/appointment-mail.ts)
- Tests. [Auth HTTP](../apps/api/test/http/auth.e2e.spec.ts#L1330) · [M2-R8](../apps/api/test/http/m2-audit.e2e.spec.ts#L597) · [M2d notifications](../apps/api/test/db/m2d-notifications.int.spec.ts#L325) · [Appointment mail template](../apps/api/test/unit/appointment-mail.spec.ts)
- As-built records. STATUS, the [OD-2 and OD-3 rows](AS_BUILT.md#m2-audit-fixes), the [D43 amendment](adr/D43-notification-delivery.md#amended-2026-12-07--api-side-reminder-cancellation), and the [backlog](BACKLOG.md).

#### Existing-test and probe changes in round 2

- [auth.e2e.spec.ts:1330](../apps/api/test/http/auth.e2e.spec.ts#L1330) previously expected exactly two `member.roles_replaced` audit rows regardless of commit order. It still expects both rows in order and requires a third `doctor.profile.created` row exactly when the final roles include doctor. In that order, the receptionist replacement committed first. The authorization, response, and final-role assertions are unchanged.
- [m2-audit.e2e.spec.ts:597](../apps/api/test/http/m2-audit.e2e.spec.ts#L597) previously described reminders as unchanged. The authorized clause now describes reminder cancellation. At [line 622](../apps/api/test/http/m2-audit.e2e.spec.ts#L622), `expect(await state()).toBe(before)` became an exact comparison against the prior state with only pending reminders changed to `cancelled`. It asserts the pending reminder exists first. Reversing these two edits reproduces the original probe SHA-256 `54eeed4912a63ab421cbd4ad5604d605da6fbd1182ef555de1213abd82c30e35`.
- [m2d-notifications.int.spec.ts:69](../apps/api/test/db/m2d-notifications.int.spec.ts#L69) changes the fixture dedupe key from `seed-<n>` to `seed-<appointmentId>-<n>` so one test can seed multiple patients in the same organization.
- [m2d-notifications.int.spec.ts:325](../apps/api/test/db/m2d-notifications.int.spec.ts#L325) replaces the legacy audit-only case with separate cases for deactivate and mark-duplicate. Both check pending and claimed reminders immediately after the API response, then verify zero SMTP calls for the cancelled claim and delivery of the other patient's reminder. The original [claimed-reminder case](../apps/api/test/db/m2d-notifications.int.spec.ts#L299) is unchanged.
- [m2d-notifications.int.spec.ts:576](../apps/api/test/db/m2d-notifications.int.spec.ts#L576) adds `India Standard Time` to the exact expected near-term reschedule email lines. The new unit test checks each recorded New York time against its seasonal zone label.

#### Round 2 spot-revert

Replacing the patient reminder UPDATE with a SELECT exited 1 and failed both new inactivation tests. Each test expected the API response to leave both rows `cancelled` with `PATIENT_INACTIVE`. The failed assertions showed one `pending` row and one `sending` row, both with `last_error = null`. [Update](../apps/api/src/modules/notifications/appointment-outbox.ts#L46) · [Assertions](../apps/api/test/db/m2d-notifications.int.spec.ts#L325)

Both tests passed after the source was restored.

- Before and after byte-exact restore SHA-256 `7eb9d1d5d08d775599d8307ad2c27a414561860bb29b7750b10caad96829a8fb`
- Mutated SHA-256 `2080141afe72880c35d22b3e5e06ff36d3497d2ac01537aeefdd56dbcba0a044`

### M2 migrator diagnostics · 2026-12-11

- **Verified** for the 0007 checksum reproduction. The recorded digest matches the current up and down SQL files with CRLF line endings. The runner stops at `verify` for `0007_m2c_appointments.up.sql` while 0008 is pending. Correcting the digest in the disposable database let 0008 apply, roll back, and reapply. [Checksum comparison and owner recovery](LOCAL_DEV_NOTES.md#m2-migration-checksum-recovery--2026-12-11) · [Regression](../apps/api/test/db/migration-diagnostics.int.spec.ts)
- **Verified** for safe diagnostics. The seven focused tests covered configuration field names, system connection errors, database authentication, SQL execution, and the checksum mismatch. [Command tests](../apps/api/test/unit/migration-command.spec.ts) · [PostgreSQL tests](../apps/api/test/db/migration-diagnostics.int.spec.ts)
- **Verified** for clean migration up/down/up on local `master` (`5e1f7e6`) and the built `m2-audit` CLI. Both fresh Testcontainers databases applied 0001–0008, rolled back 0008, and reapplied it. The resulting migration names and checksums matched. The temporary `master` worktree was removed.
- **Verified** for two full `pnpm test` runs. Each passed 668 API tests in 53 files and 114 web tests in 11 files. Both runs used four Vitest workers.
- **Verified** for lint, formatting, source typecheck, dependency boundaries, production build, byte-identical OpenAPI and client regeneration, and `git diff --check`.
- **Implemented-unverified** for recovery on the owner's PostgreSQL volume. The guarded owner commands preserve application data and leave the SQL files intact. [Owner recovery](LOCAL_DEV_NOTES.md#owner-recovery--data-kept)

The logging spot-revert emitted `migration: null` and failed with exit 1. The test expected `0009_diagnostic_fixture.up.sql` for the SQL failure. The pre-mutation and byte-exact restored SHA-256 was `4b51f9e647aee6266c689c862a3556f4def8cfbbb9e26988739dde02ef0342eb`. The mutation SHA-256 was `5ef63520e0d8eb8990a195a66d70a8c88fe3b7c4b2c2fcf4142e830486f9f7cc`.

This round changed the [migrator](../apps/api/src/core/db/migrate.ts), the [shared startup logging helpers](../apps/api/src/core/logging/startup-failure.ts), the two new test files linked above, STATUS, and the local development notes. The existing tests and migration files are unchanged.

### M2 WF-2 duplicate-warning smoke · 2026-12-12

- **Verified** with the full WF-2 Chromium test against fresh `clinik-smoke` PostgreSQL and real API, web, worker, and Mailpit services. Playwright reported `1 passed (43.9s)`. The disposable build used the current checkout's compiled artifacts on cached Linux runtime images. A temporary Compose override isolated the ports and subnet and kept registry access unnecessary. After `down -v --rmi local`, the four remaining smoke image tags were verified and removed. [WF-2](../apps/web/test/wf2-compose-smoke.spec.ts)
- The failing locator ran after both `409` and `POSSIBLE_DUPLICATE` had been asserted. The registration warning uses the confirmation dialog variant, so Chromium exposes the accessible name `Possible duplicate patients` on an `alertdialog`. The second fixture shares the first patient's date of birth and email, which satisfies the duplicate rule. The test uses the MRN returned by the first registration. The underlying sequence allows gaps. [Client handling](../apps/web/src/features/patients/patient-data.ts#L74) · [Warning](../apps/web/src/features/patients/registration.tsx#L48) · [Confirmation dialog](../apps/web/src/features/m1/ui.tsx#L236) · [Duplicate lookup](../apps/api/src/modules/patients/patient.service.ts#L143)
- **Verified** for two full `pnpm test` runs with four Vitest workers. Each passed 669 API tests in 54 files and 114 web tests in 11 files.
- **Verified** for lint, source typecheck, dependency boundaries, production build, and byte-identical OpenAPI and client regeneration. Formatting passed when Prettier was given the generated agent-hook directory's existing nested `.gitignore` alongside the root ignore files. The plain `pnpm format:check` flags the ignored, locally generated `guardModernizeDelegation.mjs`.

#### Existing-test changes

- [wf2-compose-smoke.spec.ts:8](../apps/web/test/wf2-compose-smoke.spec.ts#L8) uses `WF2_WEB_URL` and `WF2_MAILPIT_URL` when supplied. The original hard-coded URLs remain the CI defaults.
- [wf2-compose-smoke.spec.ts:328](../apps/web/test/wf2-compose-smoke.spec.ts#L328) replaces the `dialog` role lookup and whole-dialog MRN text check with an exact `alertdialog` lookup, visibility, and a visible list item containing the live MRN. Its existing-patient link must target the first patient's ID.
- [wf2-compose-smoke.spec.ts:344](../apps/web/test/wf2-compose-smoke.spec.ts#L344) adds an assertion for `acknowledgeDuplicates: true` in the request and a distinct patient ID in the response. The existing `201` and second profile assertions still run.

### M3a · Encounters, SOAP, prescriptions and clinical reads · 2026-12-12

Baseline `06b980d4e82286e5eb2729a9d153cba46ea0fc86`.

| Area                                                             | Status   | Evidence                                                                                                                                                                                                                                                                                                                          |
| ---------------------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Migration 0009, R2, R3, R5, R6, authorship and tenant RLS        | Verified | Local Testcontainers migration round trip, clinical triggers, tenant isolation and worker grants passed. [Database suite](../apps/api/test/db/m3a-emr.int.spec.ts)                                                                                                                                                                |
| Encounter lifecycle and clinical features in the original 3a run | Partial  | Local HTTP tests covered encounter start and concurrency, verification, completion gating, clinical record writes and allowed-read auditing. The separate review table credits Opus for the additional lifecycle checks. [HTTP suite](../apps/api/test/http/m3a-emr.e2e.spec.ts)                                                  |
| Workspace, chart and access panel                                | Verified | Chromium fixture tests exercised autosave, signing, amendments, accessible completion feedback, chart and allergy editing, and owner access. A separate live Chromium walkthrough used a built Next app, the real API and a disposable Testcontainers database. [Chromium suite](../apps/web/test/unit/ui-accessibility.spec.tsx) |
| WF-2                                                             | Verified | The later 3b run passed WF-2 on `clinik-smoke`. See [M3 audit close-out](#m3--full-audit-close-out--2026-12-14) for the CI evidence placeholder.                                                                                                                                                                                  |
| WF-3                                                             | Verified | The later 3b run covered the full workflow on `clinik-smoke`. See [M3 audit close-out](#m3--full-audit-close-out--2026-12-14) for the CI evidence placeholder.                                                                                                                                                                    |
| M3b                                                              | Missing  | Lab orders and results, observations, files, seed and summary management belong to the next slice. [Backlog](BACKLOG.md)                                                                                                                                                                                                          |

#### Owner browser checks

The live run signed in as the assigned doctor, checked in and started a visit, saved and signed SOAP, added a diagnosis, signed a two-item prescription, confirmed the signed note rejected editing, signed an amendment and completed the visit. A second doctor from a different branch opened the chart. The owner signed in separately, received 403 from the chart API, and saw the second doctor's read in the access panel with the MRN as the browser title. A storage check found no test clinical text in local or session storage.

> PASS live Chromium: visit check-in, start, autosave, sign, diagnosis, two-item Rx, amendment, completion, second doctor chart, owner audit panel and chart denial.

#### Existing tests and probes

| File and line                                                                                                                                                                                                                                                                         | Before                                                                 | After                                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [harness.ts:22](../apps/api/test/db/harness.ts#L22), [m2a-http.ts:27](../apps/api/test/helpers/m2a-http.ts#L27)                                                                                                                                                                       | Common harness had M2c or latest migration helpers only.               | Added the M2d fixture and an optional directory for HTTP suites. Other callers still default to the latest schema.                                                            |
| [m2-audit-migrate.int.spec.ts:25](../apps/api/test/db/m2-audit-migrate.int.spec.ts#L25), [m2d-notifications.int.spec.ts:99](../apps/api/test/db/m2d-notifications.int.spec.ts#L99), [migration-diagnostics.int.spec.ts:29](../apps/api/test/db/migration-diagnostics.int.spec.ts#L29) | Tests used latest migrations to exercise the 0008 upgrade or rollback. | Applied, rolled back or reapplied the pinned 0008 fixture. Original grants, diagnostics, SQLSTATE and migration-history assertions remain.                                    |
| [m2c-appointments.e2e.spec.ts:410](../apps/api/test/http/m2c-appointments.e2e.spec.ts#L410)                                                                                                                                                                                           | Completed immediately after check-in.                                  | Checks 409 before starting, verifies the existing fixture patient, then opens and signs via the shared helper before the original completion assertion.                       |
| [m2c-appointments.e2e.spec.ts:422](../apps/api/test/http/m2c-appointments.e2e.spec.ts#L422)                                                                                                                                                                                           | Used SQL to set `in_progress` before completion.                       | Opens and signs through the shared helper before the original completion assertion.                                                                                           |
| [m2-audit.e2e.spec.ts:178](../apps/api/test/http/m2-audit.e2e.spec.ts#L178)                                                                                                                                                                                                           | The doctor completed after the manager's 403.                          | Keeps the 403, verifies the fixture patient and opens and signs before the doctor's original successful completion.                                                           |
| [rbac-matrix.ts:203](../apps/api/test/fixtures/rbac-matrix.ts#L203), [m2a-route-coverage.e2e.spec.ts:37](../apps/api/test/http/m2a-route-coverage.e2e.spec.ts#L37), [m2a-route-coverage.e2e.spec.ts:120](../apps/api/test/http/m2a-route-coverage.e2e.spec.ts#L120)                   | Oracle and prefix checks ended at M2.                                  | Added the exact M3a role grants and the new patient and appointment routes to their existing prefix expectations.                                                             |
| [access-review.e2e.spec.ts:630](../apps/api/test/http/access-review.e2e.spec.ts#L630), [tenancy-slice2-review.e2e.spec.ts:1645](../apps/api/test/http/tenancy-slice2-review.e2e.spec.ts#L1645)                                                                                        | The route allowlist and D25 scenarios ended at M2.                     | Added all 17 M3a routes, their clinical fixtures, path and header parameters, expected role scopes and cross-tenant cases.                                                    |
| [ui-accessibility-fixture.tsx:80](../apps/web/test/unit/ui-accessibility-fixture.tsx#L80), [ui-accessibility.spec.tsx:463](../apps/web/test/unit/ui-accessibility.spec.tsx#L463)                                                                                                      | The assigned doctor used Today to complete directly.                   | Today opens a mocked visit, signs and completes. The colleague permissions and completed status assertions remain. Added the three Chromium workspace, chart and owner cases. |
| [wf2-compose-smoke.spec.ts:438](../apps/web/test/wf2-compose-smoke.spec.ts#L438), [wf2-compose-smoke.spec.ts:449](../apps/web/test/wf2-compose-smoke.spec.ts#L449)                                                                                                                    | Doctor completed the checked-in appointment directly from Today.       | Receptionist still cannot start the visit. The doctor starts, signs and completes, then verifies the same completed status on Today.                                          |
| [tsconfig.json:20](../apps/web/tsconfig.json#L20)                                                                                                                                                                                                                                     | Included the WF-2 smoke spec.                                          | Also typechecks the new WF-3 smoke spec.                                                                                                                                      |

#### Local runs

- First `pnpm test` run reported 672 API tests passed, 6 failed and 4 skipped across 56 files. The run stopped before web tests. The failures identified older completion setup, migration fixture boundaries, EMR route expectations and a missing clinician membership in the new database fixture.
- Focused rerun passed 57 API tests in six files after the fixture and route fixes. The standalone web suite passed 117 tests in 11 files.
- First passing full `pnpm test` run passed 682 API tests in 56 files and 117 web tests in 11 files with four Vitest workers.
- Second passing full `pnpm test` run passed 682 API tests in 56 files and 117 web tests in 11 files with four Vitest workers.
- Lint, source typecheck, dependency boundaries, production build and `git diff --check` passed. Regeneration was byte-identical for OpenAPI (`441fd20180bdf868e784819b9ceabf12786b1a4e8de2fe2c26c716370ae1cf7e`) and the typed client (`e522db61f1fed186a9496c237d8f0205c2bb098d0fa6a65e69db0e14722c96f2`).
- The full repository format check found a pre-existing ignored hook at `.github/modernize/.runtime/agent-hooks/guardModernizeDelegation.mjs`. The format check passed with the hook directory's existing ignore file and both root ignore files, as recorded in the M2 baseline.
- The completed test and browser logs contained zero matches for the synthetic patient identifiers and clinical text used by the M3a checks. The full HTTP workflow also checked the audit metadata and notification payloads.

#### Spot-revert proofs

Each targeted test exited with status 1 after the named mutation. Original and restored hashes match byte for byte.

| Guard removed or bypassed    | Original SHA-256                                                   | Mutated SHA-256                                                    | Restored SHA-256                                                   | Failing output                                          |
| ---------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ | ------------------------------------------------------------------ | ------------------------------------------------------- |
| R2 SOAP immutability trigger | `3529442f745a880ae651b729cbe4685a325232cc941bf74fa94ad7725197cbc6` | `c35132f7a58649dcfc6f29e4ffdfeb8a3ff7f974dc75ba37bb453db1f9804b79` | `3529442f745a880ae651b729cbe4685a325232cc941bf74fa94ad7725197cbc6` | `Expected SQLSTATE 23514, but the statement succeeded.` |
| `ENCOUNTER_NOT_SIGNED` check | `dbaaf14774f5202992065c788d49cf826954ff204b3eb6eba2d94df3c4dfa187` | `bae152d8c591a8367a4b8883d30d2cea0ff74cbb97fb900801393fe181a84ddc` | `dbaaf14774f5202992065c788d49cf826954ff204b3eb6eba2d94df3c4dfa187` | `expected 409 "Conflict", got 200 "OK"`                 |
| Clinical-read audit gate     | `2c88cfab2043e9a08d62bdc63f54a09046ff4fbf28565f216081315f07a4b409` | `08406949215c1ac34e41ce3613620ea9fa874b258b4f833a003e2acc480ccf8d` | `2c88cfab2043e9a08d62bdc63f54a09046ff4fbf28565f216081315f07a4b409` | `expected 500 "Internal Server Error", got 200 "OK"`    |
| Encounter authorship check   | `dbaaf14774f5202992065c788d49cf826954ff204b3eb6eba2d94df3c4dfa187` | `a6107677f2e5a407af23f77b0cec0d77e0e4a27389495f81483e1bc02067beeb` | `dbaaf14774f5202992065c788d49cf826954ff204b3eb6eba2d94df3c4dfa187` | `expected 403 "Forbidden", got 200 "OK"`                |

#### Changed paths

```text
 M .github/workflows/ci.yml
 M apps/api/openapi/openapi.json
 M apps/api/src/app.module.ts
 M apps/api/src/core/events/index.ts
 M apps/api/src/modules/scheduling/appointment.controller.ts
 M apps/api/src/modules/scheduling/appointment.service.ts
 M apps/api/src/modules/scheduling/index.ts
 M apps/api/test/db/harness.ts
 M apps/api/test/db/m2-audit-migrate.int.spec.ts
 M apps/api/test/db/m2d-notifications.int.spec.ts
 M apps/api/test/db/migration-diagnostics.int.spec.ts
 M apps/api/test/fixtures/rbac-matrix.ts
 M apps/api/test/helpers/m2a-http.ts
 M apps/api/test/http/access-review.e2e.spec.ts
 M apps/api/test/http/m2-audit.e2e.spec.ts
 M apps/api/test/http/m2a-route-coverage.e2e.spec.ts
 M apps/api/test/http/m2c-appointments.e2e.spec.ts
 M apps/api/test/http/tenancy-slice2-review.e2e.spec.ts
 M apps/web/src/features/appointments/appointment-data.ts
 M apps/web/src/features/appointments/appointment-drawer.tsx
 M apps/web/src/features/appointments/calendar.tsx
 M apps/web/src/features/patients/profile.tsx
 M apps/web/src/lib/api-client/problems.ts
 M apps/web/src/lib/api-client/schema.d.ts
 M apps/web/test/unit/ui-accessibility-fixture.tsx
 M apps/web/test/unit/ui-accessibility.spec.tsx
 M apps/web/test/wf2-compose-smoke.spec.ts
 M apps/web/tsconfig.json
 M as-built/AS_BUILT.md
 M as-built/BACKLOG.md
 M as-built/LOCAL_DEV_NOTES.md
 M as-built/STATUS.md
 M as-built/adr/README.md
 M packages/shared/src/index.ts
 M packages/shared/src/rbac.ts
?? apps/api/migrations/0009_m3a_emr.down.sql
?? apps/api/migrations/0009_m3a_emr.up.sql
?? apps/api/src/core/db/schema/m3a.ts
?? apps/api/src/modules/emr/clinical-read.interceptor.ts
?? apps/api/src/modules/emr/clinical-records.service.ts
?? apps/api/src/modules/emr/emr-input.ts
?? apps/api/src/modules/emr/emr.controller.ts
?? apps/api/src/modules/emr/emr.dto.ts
?? apps/api/src/modules/emr/encounter.service.ts
?? apps/api/src/modules/emr/index.ts
?? apps/api/test/db/m3a-emr.int.spec.ts
?? apps/api/test/helpers/m3a-visit.ts
?? apps/api/test/http/m3a-emr.e2e.spec.ts
?? apps/web/src/app/(workspace)/o/[orgSlug]/appointments/[appointmentId]/encounter/page.tsx
?? apps/web/src/app/(workspace)/o/[orgSlug]/encounters/[encounterId]/page.tsx
?? apps/web/src/app/(workspace)/o/[orgSlug]/patients/[patientId]/chart/page.tsx
?? apps/web/src/features/appointments/visit-action.tsx
?? apps/web/src/features/emr/emr-data.ts
?? apps/web/src/features/emr/encounter-orders.tsx
?? apps/web/src/features/emr/encounter-workspace.tsx
?? apps/web/src/features/emr/patient-chart.tsx
?? apps/web/src/features/emr/soap-editor.tsx
?? apps/web/test/wf3-compose-smoke.spec.ts
?? as-built/adr/D45-encounter-lifecycle.md
?? as-built/adr/D46-clinical-read-audit.md
?? as-built/adr/D47-diagnosis-codes.md
?? packages/shared/src/diagnosis.ts
```

### M3a · WF-3 Compose smoke fix · 2026-12-13

The WF-3 diagnosis timeout came from an exact text lookup at line 205 of the previous spec. The diagnosis text and the author's correction buttons render in the same list item, so Playwright sees the combined text. The revised smoke test checks the 201 response, the visible workspace row, and the same diagnosis ID and visible label in the second doctor's chart. [Encounter rendering](../apps/web/src/features/emr/encounter-orders.tsx#L69) · [WF-3](../apps/web/test/wf3-compose-smoke.spec.ts#L211)

The earlier prescription attempt has no request trace that identifies its original failure. The previous save handler accepted any defined success body and closed the editor before refetching. The shared handler also closed the editor after status transitions. The editor now stays open on a rejected or unconfirmed write and shows a message from `problems.ts` beside the controls. A confirmed draft updates the list directly from the returned record, so its display does not depend on another GET. The smoke test also checks that the draft response contains two saved items and both are visible before signing. [Prescription save](../apps/web/src/features/emr/encounter-orders.tsx#L329) · [WF-3 draft assertion](../apps/web/test/wf3-compose-smoke.spec.ts#L233)

#### Test changes

| File and line                                                                         | Before                                                                                      | After                                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [wf3-compose-smoke.spec.ts:211](../apps/web/test/wf3-compose-smoke.spec.ts#L211)      | Clicked Add diagnosis, then used exact text matching on a row that includes action buttons. | Verifies HTTP 201, the ICD-10 code and encounter, and the visible diagnosis row with its author control.                                                                                                                   |
| [wf3-compose-smoke.spec.ts:233](../apps/web/test/wf3-compose-smoke.spec.ts#L233)      | Clicked Save prescription draft and proceeded to Sign prescription.                         | Verifies HTTP 201, draft state and both persisted items, then signs from that visible draft.                                                                                                                               |
| [wf3-compose-smoke.spec.ts:271](../apps/web/test/wf3-compose-smoke.spec.ts#L271)      | The second doctor's chart check covered medication and owner access.                        | Also verifies the saved diagnosis by ID and its exact rendered chart label.                                                                                                                                                |
| [ui-accessibility.spec.tsx:633](../apps/web/test/unit/ui-accessibility.spec.tsx#L633) | No Chromium regression covered rejected or unconfirmed prescription saves.                  | Exercises a 409 problem response, a 201 response missing the saved items, and a confirmed multi-item 201. Checks that the form and values survive both failures and that the valid draft renders without a follow-up read. |

#### Prescription spot-revert

Temporarily accepting an unconfirmed write caused the new Chromium test to exit 1 at the alert assertion. The original and restored SHA-256 values match byte for byte.

| Original SHA-256                                                   | Mutated SHA-256                                                    | Restored SHA-256                                                   | Failing output                                                                                    |
| ------------------------------------------------------------------ | ------------------------------------------------------------------ | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| `a01e6a41455ed049499ab18c4e9a18bf728b371e6a6093580ff6a21d2ea19c43` | `3de50fa5ba64075e4f6d852f4378304a4463a4ea2b41499ef7babf5703aabf4d` | `a01e6a41455ed049499ab18c4e9a18bf728b371e6a6093580ff6a21d2ea19c43` | `Expected: "The server did not confirm the prescription save."` and `Error: element(s) not found` |

#### Live verification

**Verified** with fresh `clinik-smoke` volumes and the checkout's production build mounted into cached API and web runtime images. The worker and web proxy reached readiness, and migration `0009_m3a_emr` rolled back and reapplied before the Playwright tests. The tests ran sequentially with one Playwright worker in CI order.

```text
[1/1] apps\web\test\wf2-compose-smoke.spec.ts:208:1 › WF-2 receptionist books and moves a series, then the doctor completes the visit
  1 passed (42.1s)
[1/1] apps\web\test\wf3-compose-smoke.spec.ts:79:1 › WF-3 doctors document and complete a visit, then the owner verifies chart access
  1 passed (22.4s)
```

`docker compose -p clinik-smoke down -v --rmi local` removed the smoke containers, volumes and network. All Compose writes and migration commands targeted `clinik-smoke`.

Both full `pnpm test` runs passed with `VITEST_MAX_WORKERS=4`. Each run passed 712 API tests across 59 files and 119 web tests across 11 files. The M3a review probes retain the bytes in the branch baseline.

Lint, typecheck, boundary check, production build and `git diff --check` passed. OpenAPI and the TypeScript client regenerated byte-identically. Plain `pnpm format:check` flagged the pre-existing ignored `guardModernizeDelegation.mjs`. Formatting passed with the generated hook directory's existing `.gitignore` alongside the two root ignore files.

### M3a review fixes · 2026-12-12

| Finding                                  | Status   | Evidence                                                                                                                                                                                                                                                                                                                                                                                 |
| ---------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F1 diagnosis corrections                 | Verified | HTTP tests cover resolve, entered in error with a fixed reason code, invalid transitions, the encounter doctor's ownership, cross-tenant isolation and chart visibility. Chromium covers resolve from the workspace and correction from the chart. [HTTP](../apps/api/test/http/m3a-emr.e2e.spec.ts#L448) · [Chromium](../apps/web/test/unit/ui-accessibility.spec.tsx#L573)             |
| F2 denial audit and F3 read scope        | Verified | HTTP tests check all six read routes, tenant-scoped patient links, roles, after-rollback checkout order and 503 on denial-audit failure. The original allowed-read failure tests and the new scope guard still apply. [HTTP](../apps/api/test/http/m3a-emr.e2e.spec.ts#L601) · [Scope tests](../apps/api/test/unit/clinical-read-access.spec.ts) · [D46](adr/D46-clinical-read-audit.md) |
| F4 closed-encounter prescription signing | Verified | R3a-14 verifies `409 ENCOUNTER_CLOSED`, the unchanged unsigned draft and its items, and successful cancellation. [R3a-14](../apps/api/test/http/m3a-review.e2e.spec.ts#L432) · [D45](adr/D45-encounter-lifecycle.md)                                                                                                                                                                     |
| F6 and F7 schema follow-ups              | Partial  | Diagnosis authorship and unsigned-cancel transitions are service checks under OD-3 and §10. The SQL observations from R3a-D3 and R3a-D4 are recorded in AS_BUILT and BACKLOG. [AS_BUILT](AS_BUILT.md) · [Backlog](BACKLOG.md)                                                                                                                                                            |
| F8 access-panel zone                     | Verified | The panel labels the clinic time zone and switches between allowed and denied reads. Chromium verifies the filter and zone without calling the chart API as an owner. [Chromium](../apps/web/test/unit/ui-accessibility.spec.tsx#L633)                                                                                                                                                   |
| F9 open-encounter role veto              | Verified | The original isolated test sets the appointment to completed in the fixture and verifies the open encounter still vetoes role removal. The review records why the D38 check can also block the normal in-progress path. [HTTP](../apps/api/test/http/m3a-emr.e2e.spec.ts) · [Review](audits/2026-12-12-m3a-review.md#3-findings)                                                         |

The following lifecycle checks were first verified by Opus. Evidence for these checks comes from the named probes.

| Check                                                                                   | Status   | Evidence                                                              |
| --------------------------------------------------------------------------------------- | -------- | --------------------------------------------------------------------- |
| Stale-revision sign and double sign                                                     | Verified | [R3a-1](../apps/api/test/http/m3a-review.e2e.spec.ts#L110)            |
| Completion rollback, shared close and complete, and post-start cancel/no-show rejection | Verified | [R3a-3 through R3a-5](../apps/api/test/http/m3a-review.e2e.spec.ts)   |
| Role removal after closure and owner-plus-doctor read                                   | Verified | [R3a-6 and R3a-7](../apps/api/test/http/m3a-review.e2e.spec.ts)       |
| Real database audit failure and allowed-read checkout count                             | Verified | [R3a-9 and R3a-10](../apps/api/test/http/m3a-review.e2e.spec.ts#L301) |
| Populated 0008 upgrade and identical catalog on rollback and reapply                    | Verified | [R3a-D1](../apps/api/test/db/m3a-review.int.spec.ts#L140)             |

#### Existing-test and probe changes

| File and line                                                                                                                                                                                                                                                       | Before                                                                 | After                                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [m3a-review.e2e.spec.ts:432](../apps/api/test/http/m3a-review.e2e.spec.ts#L432)                                                                                                                                                                                     | R3a-14 expected 200 when signing a draft after closure.                | Authorized exception. Expects 409 `ENCOUNTER_CLOSED`, checks SQL state is still draft with null `signed_at`, compares all draft items with the initial response, and verifies cancellation succeeds. The original case name and preceding checks are preserved. |
| [m3a-emr.e2e.spec.ts:424](../apps/api/test/http/m3a-emr.e2e.spec.ts#L424)                                                                                                                                                                                           | Allowed-read enumeration expected exactly `resource` and `resourceId`. | Expects the added `actorRoles` metadata and keeps all route, patient and resource assertions. Added HTTP tests for diagnosis corrections and denial auditing.                                                                                                   |
| [rbac-matrix.ts:239](../apps/api/test/fixtures/rbac-matrix.ts#L239), [access-review.e2e.spec.ts:640](../apps/api/test/http/access-review.e2e.spec.ts#L640), [tenancy-slice2-review.e2e.spec.ts:1705](../apps/api/test/http/tenancy-slice2-review.e2e.spec.ts#L1705) | Oracle, access allowlist and D25 sweep covered 17 clinical routes.     | Added the diagnosis PATCH as an Own write, with a fixture diagnosis and the corresponding path parameter. R3a-8 keeps Opus's original assertions.                                                                                                               |
| [ui-accessibility.spec.tsx:573](../apps/web/test/unit/ui-accessibility.spec.tsx#L573), [ui-accessibility.spec.tsx:633](../apps/web/test/unit/ui-accessibility.spec.tsx#L633)                                                                                        | The browser suite covered chart display and the owner's allowed reads. | Added diagnosis resolve and correction. The owner test checks both audit filters and the labeled time zone while retaining its chart-request and chart-content checks.                                                                                          |

OD-4 uses a short signed note and visit completion for early departures. A dedicated abandon-visit workflow is in BACKLOG. [D45](adr/D45-encounter-lifecycle.md) · [Backlog](BACKLOG.md)

#### Probe results and spot-reverts

All 21 Opus probes passed on the restored source. R3a-14 uses the authorized assertions above. The HTTP probe file's bytes before and after the authorized block match the original, and the database probe file retained SHA-256 `26c5c519afb2b0bed40a1805a8634378c4b38889dd595b6fa9f2f79d445db7d9`. The HTTP file changed from `01945f6a051e200d9de6afd3ffa172e3f4adf82585f7f88480944ed18c1a76c9` to `ff7c16a334e369dc8dca205f5e14d02374cf5d8de22bc82d2f6a00b8f9204f49`.

| Guard temporarily removed        | Original SHA-256                                                   | Mutated SHA-256                                                    | Restored SHA-256                                                   | Failing output                                                       |
| -------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ | ------------------------------------------------------------------ | -------------------------------------------------------------------- |
| F1 repeat-resolution check       | `9b86cc8166b3a2820893e19f2a704a713230ab54a850ebb701616169f0c5fd3c` | `4146842be37c771c8e4c8dba1cc215dc4e2257794c7689fdcebe6411d54fcba5` | `9b86cc8166b3a2820893e19f2a704a713230ab54a850ebb701616169f0c5fd3c` | `expected 409 "Conflict", got 200 "OK"`                              |
| F2 denial-audit registration     | `725df8c3ed11ec8cc521ac14bdbfad2aad8e99bb36e23be146b4839cfc933bdc` | `4a28e43e75a309a60105ec317da09aee2cafc1d152f8edcc2977249d2f450fe9` | `725df8c3ed11ec8cc521ac14bdbfad2aad8e99bb36e23be146b4839cfc933bdc` | `expected [] to deeply equal [ { …(4) }, { …(4) }, { …(4) }, …(3) ]` |
| OD-2 closed encounter sign check | `9b86cc8166b3a2820893e19f2a704a713230ab54a850ebb701616169f0c5fd3c` | `746da0cbef70c577d2b9e5975e8bb780457e9ed70a0b360beca501cece466bc3` | `9b86cc8166b3a2820893e19f2a704a713230ab54a850ebb701616169f0c5fd3c` | `expected 200 to be 409 // Object.is equality`                       |

Each mutation run exited 1 and the original bytes were restored before the full test runs.

#### Files changed in the review round

- API scope and auditing in `core/access/access.ts`, `access.module.ts`, `clinical-read-access.ts`, and `core/audit/audit-writer.ts`.
- EMR validation, correction and clinical-read routing in `clinical-records.service.ts`, `clinical-read.interceptor.ts`, `emr.controller.ts`, `emr.dto.ts`, `emr-input.ts`, and `index.ts`. The correction reason codes are in `packages/shared/src/diagnosis.ts`.
- Web controls in `diagnosis-actions.tsx`, `encounter-orders.tsx`, `encounter-workspace.tsx`, and `patient-chart.tsx`. The prescription problem message is in `problems.ts`. OpenAPI and the client types were regenerated.
- Tests and fixtures are listed above. The new read-scope unit test is `clinical-read-access.spec.ts`.
- D45 and D46, AS_BUILT, BACKLOG and STATUS document the owner decisions and evidence.

#### Local verification

- Full `pnpm test` run 1 passed 712 API tests in 59 files and 118 web tests in 11 files.
- Full `pnpm test` run 2 passed 712 API tests in 59 files and 118 web tests in 11 files.
- Lint, typecheck, dependency boundaries, production build and `git diff --check` passed. The plain format check flags the pre-existing ignored agent hook. Formatting passed with its nested ignore file and both root ignore files.
- The regenerated OpenAPI and client outputs matched the build artifacts byte for byte. SHA-256 was `c77c76deb28f2d0b56913598f6b6e71ee5671caf3233ea80b95ef8221a71d6b0` for OpenAPI and `a88af16f494d00dff06ffd917a327c74be845bb40aca2e9d874cf3ae246c1ab2` for the client.
- The targeted Chromium suite passed 49 tests. PostgreSQL verification used disposable Testcontainers.

#### Git status

```text
 M .github/workflows/ci.yml
 M apps/api/openapi/openapi.json
 M apps/api/src/app.module.ts
 M apps/api/src/core/access/access.module.ts
 M apps/api/src/core/access/access.ts
 M apps/api/src/core/audit/audit-writer.ts
 M apps/api/src/core/events/index.ts
 M apps/api/src/modules/scheduling/appointment.controller.ts
 M apps/api/src/modules/scheduling/appointment.service.ts
 M apps/api/src/modules/scheduling/index.ts
 M apps/api/test/db/harness.ts
 M apps/api/test/db/m2-audit-migrate.int.spec.ts
 M apps/api/test/db/m2d-notifications.int.spec.ts
 M apps/api/test/db/migration-diagnostics.int.spec.ts
 M apps/api/test/fixtures/rbac-matrix.ts
 M apps/api/test/helpers/m2a-http.ts
 M apps/api/test/http/access-review.e2e.spec.ts
 M apps/api/test/http/m2-audit.e2e.spec.ts
 M apps/api/test/http/m2a-route-coverage.e2e.spec.ts
 M apps/api/test/http/m2c-appointments.e2e.spec.ts
 M apps/api/test/http/tenancy-slice2-review.e2e.spec.ts
 M apps/web/src/features/appointments/appointment-data.ts
 M apps/web/src/features/appointments/appointment-drawer.tsx
 M apps/web/src/features/appointments/calendar.tsx
 M apps/web/src/features/patients/profile.tsx
 M apps/web/src/lib/api-client/problems.ts
 M apps/web/src/lib/api-client/schema.d.ts
 M apps/web/test/unit/ui-accessibility-fixture.tsx
 M apps/web/test/unit/ui-accessibility.spec.tsx
 M apps/web/test/wf2-compose-smoke.spec.ts
 M apps/web/tsconfig.json
 M as-built/AS_BUILT.md
 M as-built/BACKLOG.md
 M as-built/LOCAL_DEV_NOTES.md
 M as-built/STATUS.md
 M as-built/adr/README.md
 M packages/shared/src/index.ts
 M packages/shared/src/rbac.ts
?? apps/api/migrations/0009_m3a_emr.down.sql
?? apps/api/migrations/0009_m3a_emr.up.sql
?? apps/api/src/core/access/clinical-read-access.ts
?? apps/api/src/core/db/schema/m3a.ts
?? apps/api/src/modules/emr/clinical-read.interceptor.ts
?? apps/api/src/modules/emr/clinical-records.service.ts
?? apps/api/src/modules/emr/emr-input.ts
?? apps/api/src/modules/emr/emr.controller.ts
?? apps/api/src/modules/emr/emr.dto.ts
?? apps/api/src/modules/emr/encounter.service.ts
?? apps/api/src/modules/emr/index.ts
?? apps/api/test/db/m3a-emr.int.spec.ts
?? apps/api/test/db/m3a-review.int.spec.ts
?? apps/api/test/helpers/m3a-visit.ts
?? apps/api/test/http/m3a-emr.e2e.spec.ts
?? apps/api/test/http/m3a-review.e2e.spec.ts
?? apps/api/test/unit/clinical-read-access.spec.ts
?? apps/web/src/app/(workspace)/o/[orgSlug]/appointments/[appointmentId]/encounter/page.tsx
?? apps/web/src/app/(workspace)/o/[orgSlug]/encounters/[encounterId]/page.tsx
?? apps/web/src/app/(workspace)/o/[orgSlug]/patients/[patientId]/chart/page.tsx
?? apps/web/src/features/appointments/visit-action.tsx
?? apps/web/src/features/emr/diagnosis-actions.tsx
?? apps/web/src/features/emr/emr-data.ts
?? apps/web/src/features/emr/encounter-orders.tsx
?? apps/web/src/features/emr/encounter-workspace.tsx
?? apps/web/src/features/emr/patient-chart.tsx
?? apps/web/src/features/emr/soap-editor.tsx
?? apps/web/test/wf3-compose-smoke.spec.ts
?? as-built/adr/D45-encounter-lifecycle.md
?? as-built/adr/D46-clinical-read-audit.md
?? as-built/adr/D47-diagnosis-codes.md
?? as-built/audits/2026-12-12-m3a-review.md
?? packages/shared/src/diagnosis.ts
```

## M3 · Slice 3b · 2026-12-13

| Area                                                 | Status   | Evidence                                                                                                                                                                                                                                                                                                                                                                                         |
| ---------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Migration 0010 and Synthea                           | Verified | The Testcontainers database test applies 0010 to a populated 0009 database, restores the same catalog on rollback and recreates the same 0010 catalog on reapply. The seed inserts six patients and their history, skips a malformed bundle and inserts zero rows on rerun. [Database checks](../apps/api/test/db/m3b.int.spec.ts) · [FHIR mapper checks](../apps/api/test/unit/synthea.spec.ts) |
| Lab results, reports, visit summaries and read audit | Verified | The M3b HTTP suite passed with PostgreSQL and MinIO. The D25 sweep passed 92 checks. [HTTP and MinIO checks](../apps/api/test/http/m3b.e2e.spec.ts)                                                                                                                                                                                                                                              |
| Chart, My open visits and grouped access history     | Verified | Live Chromium covered the chart, unsigned-note link, grouped reads and All filter. [WF-3](../apps/web/test/wf3-compose-smoke.spec.ts)                                                                                                                                                                                                                                                            |
| WF-3 live                                            | Verified | WF-1 and WF-2 passed, followed by WF-3 on the same `clinik-smoke` stack.                                                                                                                                                                                                                                                                                                                         |

### Owner browser checks

1. In the doctor workspace, select two lab tests, order them, sign and complete the encounter. Enter a result after completion. Check that a mismatched report is rejected, that the value remains in the form, and that a valid PDF can be released and downloaded.
2. Save and release a visit summary after closure. Check that it is visible as read-only after confirming release.
3. Open a seeded chart. Check the Labs section, the latest Vitals, a blood pressure reading, and an imported timeline entry with facility and provider.
4. From Today, open a visit from My open visits. Check the unsigned-note indicator before signing. As a receptionist on the appointment branch, open Lab status and check that only statuses appear.
5. As the clinic owner, open Record access and choose All. Check that repeated reads from one actor display together with the count, time range and resources.

### Existing test changes

| Test                                                                                                                                                                                                                 | Previous fixture or assertion                                                             | Slice 3b                                                                                                                                                             |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [M3a migration integration](../apps/api/test/db/m3a-emr.int.spec.ts#L54)                                                                                                                                             | The latest migration was assumed to be 0009.                                              | Pins the existing 0009 rollback test to migrations through 0009. The new 0010 suite tests the populated upgrade and rollback separately.                             |
| [R3a-D1](../apps/api/test/db/m3a-review.int.spec.ts#L140)                                                                                                                                                            | All three migration calls used `migrationsDirectory`, which follows the latest migration. | Authorized probe change. Uses and disposes the 0009 directory from `createM3aMigrationFixture()`. Every catalog assertion is preserved.                              |
| [EMR read enumeration](../apps/api/test/http/m3a-emr.e2e.spec.ts#L394)                                                                                                                                               | Expected six EMR GETs.                                                                    | Expects ten EMR GETs and checks the audit row for each. The M3b suite separately enumerates the file download route and verifies allowed and denied audit entries.   |
| [Oracle](../apps/api/test/fixtures/rbac-matrix.ts#L276) · [D25 scenarios](../apps/api/test/http/tenancy-slice2-review.e2e.spec.ts#L1750) · [Route enumeration](../apps/api/test/http/access-review.e2e.spec.ts#L649) | Listed routes through M3a.                                                                | Adds all 15 M3b routes and checks scopes, URLs, foreign resources and platform-admin hiding. The appointment route enumeration adds lab status.                      |
| [Clinical read policy](../apps/api/test/unit/clinical-read-access.spec.ts#L24)                                                                                                                                       | The source scan permitted the `clinical.read` route decorator.                            | Also permits the declarative `clinical.released.read` decorator and tests the branch-scoped receptionist status policy.                                              |
| [Chromium fixture](../apps/web/test/unit/ui-accessibility.spec.tsx#L117) · [WF-3](../apps/web/test/wf3-compose-smoke.spec.ts#L262)                                                                                   | The workspace and chart used MRNs as tab titles.                                          | Expects the generic site title. WF-3 also adds separate author and reader branches, both seed passes, the lab and file flow, summary release and the access filters. |
| [HTTP fixture](../apps/api/test/helpers/m2a-http.ts#L36)                                                                                                                                                             | Started the API with its default providers.                                               | Accepts an optional storage implementation for MinIO tests. Existing callers retain the default.                                                                     |
| [M2a profile title test](../apps/web/test/unit/m2a-workflows.spec.tsx#L509)                                                                                                                                          | Expected the patient MRN in the tab title.                                                | Expects the generic title and checks that it omits the MRN and name.                                                                                                 |

The separate [0010 test](../apps/api/test/db/m3b.int.spec.ts) starts with clinical data at 0009 and checks catalog equality after rollback and reapply.

### Live acceptance

Ran on `clinik-smoke` after the owner confirmed the clinic stack was stopped. The Compose run used `172.29.31.0/24` because the stopped clinic retained the default subnet. Migration 0010 rolled back and reapplied before the workflow tests.

```text
WF-1 passed.
  29 passed (2.1m)
  1 passed (2.7m)
  1 passed (18.0s)
```

The 29 browser security checks ran with WF-1. The next two lines are WF-2 and WF-3 in order. The first WF-3 attempt reached the grouped-read assertion and showed the grouped rows in the browser. The retry passed after the selector was scoped to the resource and count text. The live scans checked 38 clinical and fixture sentinels across 1,017 service log lines and found zero matches. The smoke project was removed with `down -v --rmi local`.

### Synthea seed counts

The first import inserted six patients, 362 encounters, 207 conditions, nine allergies, 194 prescriptions and 2,835 observations. The second run inserted zero for all six resource types. Testcontainers also exercised skipping one malformed bundle before loading the six valid bundles. [Seed verification](../apps/api/test/db/m3b.int.spec.ts)

### Local verification

| Check                                                         | Result                                                                                                                                                                                                                 |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Migration fixtures                                            | Eight tests passed across R3a-D1 and the 0010 database suite. The new test compared the populated 0009 catalog after rollback and the 0010 catalog after reapply.                                                      |
| D25 and clinical read policy                                  | 92 tests passed.                                                                                                                                                                                                       |
| Initial `pnpm test`                                           | API 691 passed, 32 failed. The failures identified stale route scenarios, a decorator scan and the historical migration fixture assumption. The web suite starts after the API suite passes.                           |
| Second `pnpm test`                                            | API 724 passed. Web 118 passed and one failed on the legacy MRN title assertion, which was updated under the 3b privacy requirement.                                                                                   |
| Final `pnpm test`                                             | API 724 passed in 62 files. Web 119 passed in 11 files.                                                                                                                                                                |
| Lint, typecheck, dependency boundaries and `git diff --check` | Passed.                                                                                                                                                                                                                |
| `pnpm format:check`                                           | Flags the pre-existing ignored `.github/modernize/.runtime/agent-hooks/guardModernizeDelegation.mjs`.                                                                                                                  |
| Build and API generation                                      | Build passed. SHA-256 stayed `8d24b945b21fa916a32d689115519bdc17b20ad041f36c09ce9b8f15abd8a6d8` for `openapi.json` and `f43ccba761ea963ac8b787c1d61480f3ced2cdee2406823740dc610aee7d8b93` for the generated web types. |
| `pnpm audit --prod`                                           | No known vulnerabilities found.                                                                                                                                                                                        |

### Spot reverts

Disabling each guard made its corresponding assertion fail. The before and restored SHA-256 hashes match byte for byte.

| Guard              | Original and restored SHA-256                                      | Mutated SHA-256                                                    | Failing check                                                                              |
| ------------------ | ------------------------------------------------------------------ | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| Magic bytes        | `45766b40b71c9a58c7a46f71e5f267fdceb791979debc44ff1d93cc987956e9c` | `c9627f2f873ba70bf5f75041f9135210c1d67ce21a20b80e7f1f1ca10b5bdfef` | `verifies PDF bytes and digest, deletes spoofed files, and issues safe expiring downloads` |
| Seed `ON CONFLICT` | `52a3b3ad413f710885d74386dae79d0b15683237a562c414d6d487b6ffe18e92` | `4c38f8e0f55ef59f916f88f5fc5b11c0239c7a09a19a0dd342412bd8ceb1c3cc` | `imports all good bundles, skips malformed bundles and inserts zero rows on rerun`         |
| Release once       | `0d6bd2eb55bea0ff0ae8cf414f2b34a36a4ab35f69e5a17571dc9a2e590a009f` | `015f57da5a8803ce09d6c3e5a7809d16b954f1e973bfc059ce05760d93b52e45` | `orders multiple tests, collects, enters after close, corrects and releases exactly once`  |
| `SUMMARY_RELEASED` | `62052b3d03b0ca1e5ef38930414ca1aa989f797f08cb2badffdb6590c7b8d15b` | `81b4ad1c1489d805d8047c280b2071220b9f4c6f8032839ef3fb614c0efe95ec` | `cancels a pending order and freezes a released closed-visit summary`                      |
| Download audit     | `ea9049e54319c662bec7a20b48db199a3c1274419ca45c7d716facf302592957` | `d69fc8b2a5084eb482ec33e1e2c38c4bcee903682bb1137a069cdec9c49068ed` | `enumerates each route and checks tenant isolation, RBAC and allowed/denied read auditing` |

## M3 · Slice 3b review fixes · 2026-12-13

- Added eleven Chromium cases to the normal web suite. The browser fixtures are checked against the generated OpenAPI types. They exercise post-close lab entry and release, both upload outcomes, summary release, labs and vitals, imported encounters, the signed-in doctor's open visits, grouped access and All, and the receptionist's allowed and denied Lab status views. [Browser tests](../apps/web/test/unit/m3b-web.spec.tsx)
- Added three storage proxy tests for a different bucket, an extra path segment, and a MinIO refusal. Added API tests for uploader-only confirmation and for excluding the other doctor's visit and patient from a My open visits response and its audit rows. [Storage tests](../apps/web/test/unit/m3b-storage.spec.ts) · [HTTP tests](../apps/api/test/http/m3b.e2e.spec.ts#L370)
- The invitation test starts its own Mailpit Testcontainer and connects through the randomly mapped SMTP port. Its earlier startup check waited for exposed ports. It now waits for `smtp.verify()` before issuing the invitation. The test assertions are unchanged. [Mailpit setup](../apps/api/test/http/auth.e2e.spec.ts#L1536)
- All six Synthea bundles were renamed to `<Patient.id>.json`, with byte-identical contents. The per-bundle expectations use the new sorted order and retain their counts. [Mapper test](../apps/api/test/unit/synthea.spec.ts) · [D52](adr/D52-synthea-seed.md)
- The 3b proxy logged refused or expired links with the HTTP method and status. D49 records the current diagnostics. D46 audits API link issuance. Deferred work covers scoped MinIO credentials and objects re-uploaded after rejection. [D49](adr/D49-file-storage.md) · [Backlog](BACKLOG.md)
- The protected-core diff is empty for `apps/api/src/core/auth/` and `apps/api/src/modules/identity/core/`. SHA-256 checks matched the starting bytes for the Opus review files and the owner's `AGENTS.md`. `test-results/` is ignored, and the old `test-results/m3b-git-status.txt` was deleted.

### Review verification

The web suite grew from 131 to 145 tests with the Opus probes included. The 14 additions are eleven Chromium tests and three storage proxy tests. The original Slice 3b suite had 119 web tests before the Opus probes.

| Check                                                                | Result                                                                                                                                                                             |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm test`, run 1                                                   | Verified. API 738 tests in 64 files. Web 145 tests in 14 files.                                                                                                                    |
| `pnpm test`, run 2                                                   | Verified. API 738 tests in 64 files. Web 145 tests in 14 files.                                                                                                                    |
| Opus review probes and Mailpit invitation                            | Verified. Both full runs passed all 12 API and 12 web Opus probes and the invitation test.                                                                                         |
| Lint, typecheck, dependency boundaries, build and `git diff --check` | Verified.                                                                                                                                                                          |
| OpenAPI and web client generation                                    | Verified. Regeneration preserved both files byte-for-byte.                                                                                                                         |
| `pnpm format:check`                                                  | Partial. Prettier passed on the changed files. The repository-wide check flags the pre-existing Git-ignored `.github/modernize/.runtime/agent-hooks/guardModernizeDelegation.mjs`. |

### Review spot reverts

Each mutation ran only its new regression test. The corresponding assertion failed, and the source was restored byte-for-byte.

| Check                     | Original and restored SHA-256                                      | Mutated SHA-256                                                    | Failure                                                            |
| ------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| R3b-02 proxy bucket guard | `4ecb967e801c74a76ac76f76ef13809ddad59646b575229932099c562791614e` | `a37e07abe0b82abb54f93a6a4d68b64dace10738eeb5f9ea8fd6b67b4d2266b`  | Expected 404, received 200 from the mocked upstream.               |
| R3b-03 uploader guard     | `45766b40b71c9a58c7a46f71e5f267fdceb791979debc44ff1d93cc987956e9c` | `f9a47672e225f0d6e24e14d90140c0732b157c44029600552f4e12c5a0124ebd` | Expected 403 Forbidden, received 409 Conflict.                     |
| R3b-01 All access filter  | `65ae7cff9ba8611aa4942e3554b68a8589214b356b8b25a4dce846693cad33f5` | `c53037fa1af6f0a66a36cd9ccb313c98eeaffc90bfbbf80624ecce9d61cc1acb` | Expected `clinicalReads=all`, received `null` for `clinicalReads`. |

## M3 · Slice 3b owner browser checks · 2026-12-14

- **Verified** — Read-only MinIO checks returned 200 for readiness and 404 `NoSuchBucket` for `clinik-files`. The earlier API implementation could start with storage disabled when all four variables were absent, then mapped an absent client and every storage exception to the same 503. The owner process's launch environment and the exact branch that returned the historical 503 remain unverified. [Storage startup](../apps/api/src/modules/files/storage.ts#L183) · [503 handling](../apps/api/src/modules/files/files.service.ts#L32)
- **Verified** — A host API start without storage settings exits with `storage.config` and `STORAGE_NOT_CONFIGURED`. With a configured MinIO Testcontainer, startup creates a missing private bucket and verifies it on subsequent starts. Wrong MinIO credentials produce HTTP 403 and `InvalidAccessKeyId` in the startup diagnostic. [Bootstrap](../apps/api/src/modules/files/storage.ts#L89) · [Host-run setup](LOCAL_DEV_NOTES.md#host-run-api-and-web)
- **Verified** — The API's storage failure log uses a six-field allowlist. Chromium retains both the result and selected report for API and proxy storage outages. Numeric fields show accessible inline errors for malformed decimals, an inverted range, and API validation codes. The API tests cover result and correction validation without echoing submitted values. [Logging test](../apps/api/test/unit/m3b-storage-failure.spec.ts) · [Chromium tests](../apps/web/test/unit/m3b-web.spec.tsx) · [API tests](../apps/api/test/http/m3b.e2e.spec.ts)
- **Verified** — The logging spot revert failed three allowlist assertions. The bucket bootstrap spot revert left the bucket absent and failed the independent `HeadBucket` assertion. Both mutations ran in the test loader and left the application files byte-for-byte intact.
- **Verified** — Both `pnpm test` runs passed 744 API tests in 66 files and 150 web tests in 14 files each. `pnpm lint`, `pnpm typecheck`, `pnpm boundary:check`, `pnpm build`, changed-file Prettier and `git diff --check` passed.
- **Partial** — `pnpm format:check` flags the pre-existing Git-ignored `.github/modernize/.runtime/agent-hooks/guardModernizeDelegation.mjs`.

## M3 · Full-audit close-out · 2026-12-14

- **Verified** for the prior live WF-2 and WF-3 run on `clinik-smoke`. This evidence supersedes the 3a workflow rows. The owner can replace `<CI compose-smoke job URL>` with the job URL for the audit-fix revision.
- **Implemented-unverified** for WF-3 on the audit-fix revision. The owner browser check uses the [host template](LOCAL_DEV_NOTES.md#host-run-api-and-web) to start all three development processes and attach a PDF to a synthetic lab result.
- M3-F07 chart pagination and the M3-F09 check-in date window are in [BACKLOG](BACKLOG.md). The doctor-start video workflow is scoped to M4 and tracked in the same backlog.
- **Verified** — The compiled web process exited 1 with `web startup failed STORAGE_INTERNAL_ORIGIN` when its origin was missing. The isolated Next dev server returned 403 against a loopback storage stub and logged the allowlisted `AccessDenied` diagnostic. The PHI scan found zero matches in its 12 captured log lines and failed on a deliberately seeded synthetic match.
- **Verified** — Lint, typecheck, boundary checks, build, `git diff --check` and Prettier on the changed paths passed. `pnpm audit --prod` reported no known vulnerabilities. OpenAPI and client regeneration preserved both files byte-for-byte.
- **Verified** — Each of the two full `pnpm test` runs passed 761 API tests in 69 files and 162 web tests in 16 files, including all 16 M3 audit probes. The PHI scan found zero matches across 4,218 lines from each run. The scoped link check found zero broken links across 857 links.
- **Partial** — The repository-wide formatter flags the pre-existing ignored `.github/modernize/.runtime/agent-hooks/guardModernizeDelegation.mjs`.

### Audit probes

| Guard                                                               | Previous assertion                                                      | Current assertion                                                                                       |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| [m3-audit.spec.tsx:31](../apps/web/test/unit/m3-audit.spec.tsx#L31) | Six problem codes used the generic message.                             | Only `REQUEST_CLOSED` uses the generic fallback.                                                        |
| [m3-audit.spec.tsx:58](../apps/web/test/unit/m3-audit.spec.tsx#L58) | A missing storage origin failed on request with 503.                    | Startup validation names the missing origin and the proxy returns 503 without calling storage.          |
| [m3-audit.spec.tsx:68](../apps/web/test/unit/m3-audit.spec.tsx#L68) | A missing bucket fell back to `clinik-files` and forwarded the request. | Startup validation names the missing bucket and the proxy returns 503 without forwarding.               |
| [m3-audit.spec.tsx:78](../apps/web/test/unit/m3-audit.spec.tsx#L78) | `ECONNREFUSED` logged only method and status.                           | The 502 logs `proxy.fetch`, `PUT`, `TypeError`, the allowlisted `ECONNREFUSED` code and numeric status. |

The web file matches its original bytes outside these four test blocks. The API probes and the audit report match their original SHA-256 hashes.

### Audit spot reverts

| Guard                 | SHA-256 before and after restoration                               | Mutated SHA-256                                                    | Failing output                                                                                                     |
| --------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| F02 missing bucket    | `4ad6546bdc3db66a35deb7eb62b2a4a978df7daf1078c30b9574a7ef6de1772b` | `574860a229857c487a6c1104f78711b9b74abd008c90dd0c458bd0ca020c90a0` | `AssertionError: expected 200 to be 503`                                                                           |
| F03 fetch diagnostics | `4ad6546bdc3db66a35deb7eb62b2a4a978df7daf1078c30b9574a7ef6de1772b` | `d50b5c76b0c58e2bb602652098a70e502df89ca8dd978da46ceb4e61303cdb5c` | `AssertionError: expected "warn" to be called once with arguments` with received `{ method: 'PUT', status: 502 }`. |
| F08 inspect deadline  | `6e45e88e96876338e9737c5c6688cc7282a4b2a63ea1d9e77d2391fffbbbae32` | `c492564bbe1acea2de6af335e7768ba1ba01fbfb84417c8c0820ecc584de7070` | `Error: Timeout of 2000ms exceeded`                                                                                |

## M4 · Slice 4 · Telehealth

| Area                                                    | Status                 | Evidence                                                                                                                                                                                                  |
| ------------------------------------------------------- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Video sessions, Daily tokens and doctor visit lifecycle | Verified               | Nine M4 HTTP tests and four Daily contract tests passed. [M4 HTTP](../apps/api/test/http/m4-telehealth.e2e.spec.ts) · [Daily contract](../apps/api/test/unit/daily.spec.ts)                               |
| Migration 0011                                          | Verified               | Applied 0011 to populated 0010, rolled it back, reapplied it, and checked the retained appointment, RLS, composite FK and runtime grants. [Migration test](../apps/api/test/db/m4-telehealth.int.spec.ts) |
| Portal invitations, patient linkage, chat and D46       | Verified               | The M4 HTTP suite covered invitation lifecycle, current link checks, chat participants and audit rows. [M4 HTTP](../apps/api/test/http/m4-telehealth.e2e.spec.ts)                                         |
| Doctor consultation and patient join                    | Verified               | Four local Chromium and header cases passed. [Chromium coverage](../apps/web/test/unit/m4-web.spec.tsx) · [Headers](../apps/web/test/unit/telehealth-headers.spec.ts)                                     |
| Live WF-1–WF-4                                          | Verified               | All four workflows passed on a fresh `clinik-smoke` stack with fake Daily after the owner confirmed `clinik-os` was stopped. [WF-4](../apps/web/test/wf4-compose-smoke.spec.ts)                           |
| Local Mailpit patient invitation                        | Verified               | WF-4 delivered the invitation, accepted it in Chromium, and signed the linked patient in from a fresh browser context. [WF-4](../apps/web/test/wf4-compose-smoke.spec.ts)                                 |
| Real Daily sandbox browser check                        | Implemented-unverified | [Local workflow](LOCAL_DEV_NOTES.md#daily-and-patient-invitations)                                                                                                                                        |

### M4 local checks

- `pnpm build` passed. The build regenerated the OpenAPI snapshot and client byte-for-byte.
- The built web app returned the expected headers for the room, join, portal, login and Today documents on an isolated loopback port. Playwright discovered the WF-4 and live header tests.
- `pnpm lint`, `pnpm typecheck`, `pnpm boundary:check` and `git diff --check` passed locally. Repository-wide formatting reports the pre-existing ignored `.github/modernize/.runtime/agent-hooks/guardModernizeDelegation.mjs`.
- The first `pnpm test` run reported 770 passed, 3 failed and 1 skipped across 72 API files. The web command did not run after the API failed. The failed cases identified an incomplete migration fixture, a stale appointment route inventory and a legacy encounter fixture that needed to retain its checked-in state.
- The second `pnpm test` run passed all 775 API tests across 72 files and all 166 web tests across 18 files. After tightening chat authorization order for malformed cross-patient requests, the focused M4 HTTP suite passed all nine cases again.
- The PHI scan found zero matching lines in 4,654 lines from the first full run, 4,587 lines from the second, and 124 lines from the final focused M4 capture.
- The compiled API refused to start in production without `DAILY_API_KEY`. Its startup log identified the field name.
- `pnpm audit --prod` requires registry access. It was deferred under the local-only permission limit.

### Live smoke verification · 2026-12-14

The local run used the current checkout's build artifacts, cached runtime images and packages already installed in the workspace. A separate subnet avoided the stopped owner's network. Migration 0011 applied to the fresh database, pg-boss started, and API health passed through the web proxy.

The first startup exposed missing S3 SDK files in the cached API base. Packaging the installed SDK files restored startup. WF-4 then reached invitation acceptance and stopped on an exact logout URL assertion. The corrected fixture uses a fresh browser context to verify that the linked patient can sign in.

```text
WF-1 passed.
Video headers: 1 passed (4.7s)
WF-2: 1 passed (32.8s)
WF-3: 1 passed (33.5s), six Synthea bundles, zero inserts on rerun
WF-4 booking, portal invite, login and waiting passed
WF-4 participant tokens, colleague denial, chart and bidirectional chat passed
WF-4 prescription and SOAP signed, call ended, visit completed and expired token refused
WF-4: 1 passed (29.4s)
Log 1: 652 lines, 0 matching lines
```

Cleanup left zero `clinik-smoke` containers, volumes, networks or image tags. The owner stack remained stopped.

### M4 spot reverts

Each mutation ran in Vitest's transform hook with a disposable PostgreSQL database. SHA-256 of the source file was identical before and after each run. The mutated module hash identifies the code executed for the negative control.

| Guard                                       | Source SHA-256 before and after                                    | Mutated SHA-256                                                    | Failing assertion                                                                                       |
| ------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| Token participant                           | `ae627694ce559f3a34eb91bb42f808cde7f3baaccb41336254bc67f6da13c0bb` | `ffc5e6e57ff440c1a5b43c83789056bc207b65c516a67d8e46022eee294a18b2` | Expected 403, received 200 for another doctor.                                                          |
| Token time window                           | `ae627694ce559f3a34eb91bb42f808cde7f3baaccb41336254bc67f6da13c0bb` | `d4c3c2aa0a52ef609b7600b11dc107460c892575b14a6947735c9f734a036ac0` | Expected 409, received 200 just before the window opened.                                               |
| Daily room privacy and expiry               | `ae627694ce559f3a34eb91bb42f808cde7f3baaccb41336254bc67f6da13c0bb` | `113b74503988a5f7b876c9a809d2d1a40149e37804d268bf4432739b6b09b34b` | Expected private and `exp=1935741240`, received public and `exp=1935741300`.                            |
| Daily call outside the database transaction | `634a3e3122a646f935a51315ff10828cd090a2f2a8fbe190fe3873e24963cdad` | `47a8877070f3578949d852bb9835b3c99e95185a96d1c6d49c4983adf9dd26f5` | PostgreSQL reported an open transaction in the provider probe. The request returned 500 instead of 200. |
| Chat participant                            | `ae627694ce559f3a34eb91bb42f808cde7f3baaccb41336254bc67f6da13c0bb` | `ffc5e6e57ff440c1a5b43c83789056bc207b65c516a67d8e46022eee294a18b2` | Expected 403, received 200 on a chat read by another doctor.                                            |
| Portal patient link                         | `ae627694ce559f3a34eb91bb42f808cde7f3baaccb41336254bc67f6da13c0bb` | `4c546f2e6e23572e75245f6c4186c53dd2db877c7aa1ad0623de8e4fdfb2b988` | Expected one linked video visit, received visits for two patients.                                      |

### Existing test changes

| Test                                                                                                                                                    | Before M4                                                                                    | Current                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| [M3 encounter fixture](../apps/api/test/http/m3a-emr.e2e.spec.ts#L68)                                                                                   | Started a checked-in video appointment from a fixed historical date without a video session. | Keeps legacy check-in and derives the video session from the appointment timestamps so the visit starts in its window. |
| [Appointment route inventory](../apps/api/test/http/m2a-route-coverage.e2e.spec.ts#L122)                                                                | Enumerated the M2 and M3 appointment routes.                                                 | Includes the consultation-session lookup and its telehealth participant permission.                                    |
| [D25 route inventory](../apps/api/test/http/access-review.e2e.spec.ts#L649)                                                                             | Enumerated M1–M3 staff routes.                                                               | Includes staff consultation and portal invitation routes.                                                              |
| [D25 staff sweep](../apps/api/test/http/tenancy-slice2-review.e2e.spec.ts#L1442)                                                                        | Covered existing staff and platform routes.                                                  | Includes M4 permission, same-clinic nonparticipant and foreign-resource cases.                                         |
| [Independent RBAC table](../apps/api/test/fixtures/rbac-matrix.ts#L732) and [role snapshot](../apps/api/test/unit/__snapshots__/rbac.spec.ts.snap#L116) | Had no implemented portal video grant.                                                       | Adds the D57 Own grant for the patient role.                                                                           |
| [Live browser security headers](../apps/web/test/audit/security-headers.spec.ts#L21)                                                                    | Checked the common headers and anti-framing defaults.                                        | Also checks camera, microphone and Daily frame policy on room and join pages.                                          |
| [Migration fixtures](../apps/api/test/db/harness.ts#L58) and [Chromium fixture loader](../apps/web/test/unit/chromium-fixture.ts#L15)                   | Used schema versions through 0010 and a fixed browser fixture entry.                         | Adds the 0011 migration fixture and allows a separate M4 Chromium entry.                                               |

### M4 worktree

`git status --short --untracked-files=all` on `m4-telehealth` at `86ebad723d57bea298366733515c65e07298f4d3`.

```text
 M .env.host.example
 M .github/workflows/ci.yml
 M apps/api/openapi/openapi.json
 M apps/api/src/app.module.ts
 M apps/api/src/core/access/access.module.ts
 M apps/api/src/core/access/clinical-read-access.ts
 M apps/api/src/core/config/config.ts
 M apps/api/src/core/db/schema/m1a.ts
 M apps/api/src/core/errors/problem-details.filter.ts
 M apps/api/src/core/events/index.ts
 M apps/api/src/core/logging/startup-failure.ts
 M apps/api/src/core/openapi/generate.ts
 M apps/api/src/main.ts
 M apps/api/src/modules/emr/emr.controller.ts
 M apps/api/src/modules/emr/index.ts
 M apps/api/src/modules/identity/auth-profile.service.ts
 M apps/api/src/modules/identity/auth.dto.ts
 M apps/api/src/modules/scheduling/appointment.service.ts
 M apps/api/src/modules/tenancy/invitation.dto.ts
 M apps/api/src/modules/tenancy/invitation.service.ts
 M apps/api/src/modules/tenancy/organization.controller.ts
 M apps/api/test/db/harness.ts
 M apps/api/test/fixtures/rbac-matrix.ts
 M apps/api/test/http/access-review.e2e.spec.ts
 M apps/api/test/http/m2a-route-coverage.e2e.spec.ts
 M apps/api/test/http/m3a-emr.e2e.spec.ts
 M apps/api/test/http/tenancy-slice2-review.e2e.spec.ts
 M apps/api/test/unit/__snapshots__/rbac.spec.ts.snap
 M apps/web/next.config.ts
 M apps/web/src/components/auth/account.tsx
 M apps/web/src/features/appointments/appointment-data.ts
 M apps/web/src/features/appointments/visit-action.tsx
 M apps/web/src/features/emr/encounter-workspace.tsx
 M apps/web/src/features/m1/shell.tsx
 M apps/web/src/features/patients/profile.tsx
 M apps/web/src/lib/api-client/client.ts
 M apps/web/src/lib/api-client/problems.ts
 M apps/web/src/lib/api-client/schema.d.ts
 M apps/web/test/audit/security-headers.spec.ts
 M apps/web/test/unit/chromium-fixture.ts
 M as-built/AS_BUILT.md
 M as-built/BACKLOG.md
 M as-built/LOCAL_DEV_NOTES.md
 M as-built/STATUS.md
 M as-built/adr/README.md
 M docker-compose.yml
 M docker/Dockerfile
 M packages/shared/src/rbac.ts
 M scripts/phi-log-scan.mjs
?? apps/api/migrations/0011_m4_telehealth.down.sql
?? apps/api/migrations/0011_m4_telehealth.up.sql
?? apps/api/src/core/db/schema/m4.ts
?? apps/api/src/modules/telehealth/daily.ts
?? apps/api/src/modules/telehealth/index.ts
?? apps/api/src/modules/telehealth/telehealth.controller.ts
?? apps/api/src/modules/telehealth/telehealth.dto.ts
?? apps/api/src/modules/telehealth/telehealth.service.ts
?? apps/api/src/modules/telehealth/video-window.ts
?? apps/api/test/db/m4-telehealth.int.spec.ts
?? apps/api/test/http/m4-telehealth.e2e.spec.ts
?? apps/api/test/unit/daily.spec.ts
?? apps/web/src/app/(workspace)/o/[orgSlug]/appointments/[appointmentId]/room/page.tsx
?? apps/web/src/app/portal/[clinicId]/visits/[sessionId]/join/page.tsx
?? apps/web/src/app/portal/page.tsx
?? apps/web/src/features/patients/portal-invitation.tsx
?? apps/web/src/features/telehealth/call.tsx
?? apps/web/src/features/telehealth/doctor-room.tsx
?? apps/web/src/features/telehealth/portal.tsx
?? apps/web/src/features/telehealth/video-data.ts
?? apps/web/test/unit/m4-browser-fixture.tsx
?? apps/web/test/unit/m4-web.spec.tsx
?? apps/web/test/unit/telehealth-headers.spec.ts
?? apps/web/test/wf4-compose-smoke.spec.ts
?? as-built/adr/D54-video-visit-lifecycle.md
?? as-built/adr/D55-daily-rooms-and-tokens.md
?? as-built/adr/D56-daily-provider.md
?? as-built/adr/D57-patient-video-portal.md
?? as-built/adr/D58-video-security-headers.md
```

## M4 · Slice 4 · Review fixes

| Area                           | Status   | Evidence                                                                                                                                                                                                                                   |
| ------------------------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Room closure and retry         | Verified | HTTP tests cover End, cancellation, no-show, completion and conversion to in-person. The provider failure cases return 503 after commit and a retry expires the room. The End provider probe observed zero open `clinik-api` transactions. |
| Post-provider eligibility      | Verified | The End and conversion probes pause the provider operation, close the room, resume the stale request and check that the API refuses the token and expires the room again.                                                                  |
| Patient access and invitations | Verified | Tests cover invitation email changes after issue, a linked patient losing verification and independent staff and patient grants. The invitation-specific error preserves the visit-start message.                                          |
| Full chart and chat audit      | Verified | The browser fixture opens the full D59 chart and retries End after a provider failure. D46 chart reads remain audited. HTTP checks verify the two nonempty chat pages, empty polling and the refused-token audit fields.                   |
| Daily recording setting        | Verified | The local request contract checks `enable_recording: false`. Hosted Daily behavior and participant renaming require the browser check in [BACKLOG](BACKLOG.md).                                                                            |

### Authorized Opus probe changes

| Probe and current file line                                                    | Previous assertion                                                                                         | Current assertion                                                                                                                                                                            |
| ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [R4-E1](../apps/api/test/http/m4-review.e2e.spec.ts#L359), originally line 359 | End and cancellation made no Daily update. An earlier patient credential worked until the scheduled close. | Each operation sends one expiry update with `exp` equal to the current time. End refuses the previous credential. The setup stays byte-identical.                                            |
| [R4-E2](../apps/api/test/http/m4-review.e2e.spec.ts#L409), originally line 402 | The stale token request restored the old room expiry and the earlier credential worked after conversion.   | The stale request returns 404 and the final expiry matches the conversion expiry. The earlier credential is refused. The setup stays byte-identical.                                         |
| [R4-C1](../apps/api/test/http/m4-review.e2e.spec.ts#L551), originally line 537 | `expect(rows.length).toBeGreaterThanOrEqual(3)` counted an empty poll.                                     | `expect(rows).toHaveLength(2)` checks one row per nonempty page. The empty poll's response request ID is absent from the audit rows. The setup and remaining assertions stay byte-identical. |

The other review specs and the review report retain their original bytes. `docs/`, `AGENTS.md`, `core/auth/` and `modules/identity/core/` have no worktree diff.

### Review spot-reverts

Each test ran with a single in-memory Vitest transform. SHA-256 matched before and after each run, so the worktree source retained its exact bytes. Each isolated mutant exited 1 at the corresponding acceptance assertion.

| Change removed              | Source SHA-256 before and after                                    | Mutated source SHA-256                                             | Failing output                                                  |
| --------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ | --------------------------------------------------------------- |
| End after-commit expiry     | `741600430b620df67715c3fb1b572f14e722280914f2db6525a3940e560996b4` | `9fec6d3517cb3c76dc170a76c30eeb389f7b9828a1e9a8c024f7207aad5d08bb` | Expected 503 Service Unavailable, got 204 No Content.           |
| Post-provider token recheck | `741600430b620df67715c3fb1b572f14e722280914f2db6525a3940e560996b4` | `56a39c1d8df130a2075dbdd0633dea1f2f20fb7428a9b0b035935da472601f86` | Expected 409 Conflict, got 200 OK.                              |
| Invitation email match      | `62119f685dc72d0c663132216398e64844f4e764133839c85a769cabf8fefde8` | `1c1f79dc37aa7a7c91c3439e4820aed0a9e96fac00302b26060265737791be69` | Expected 404 Not Found, got 204 No Content.                     |
| Verified portal link        | `741600430b620df67715c3fb1b572f14e722280914f2db6525a3940e560996b4` | `27912ebe7ff4306c3e67db68a1b6715037dd0f667dfa0d7dad9bf780bb86329a` | Expected `[]`, got one appointment for the de-verified profile. |
| Explicit recording off      | `741600430b620df67715c3fb1b572f14e722280914f2db6525a3940e560996b4` | `34a2eade35507d4db2f9094b6dd483aa75734c8a209ed522e67fb0320bbff7b5` | Expected `enable_recording: false`, received `null`.            |

### Review-fix checks

- The first verification run found two M2d notification regressions on the historical test schema. The final event handlers skip the video-session lookup for ordinary in-person rescheduling and terminal in-person transitions. All 52 focused M2d and M4 API tests passed on the corrected code.
- Two full `pnpm test` runs passed on the final code on 14 December 2026. Each passed 800 API tests across 74 files and 176 web tests across 20 files. Run 1 completed at 19:31:56 IST and run 2 at 19:38:39 IST. SHA-256 matched before and after both runs for all 75 changed non-documentation paths. `pnpm phi:log-scan` found zero matches in each 5,031-line test log.
- `pnpm lint`, `pnpm typecheck`, `pnpm boundary:check`, `pnpm build` and `git diff --check` passed. OpenAPI and the TypeScript client regenerated byte-identically. The scoped as-built links resolved.
- `pnpm audit --prod` exited 0 with `No known vulnerabilities found`.
- Prettier passed on the changed files in scope. Workspace-wide `pnpm format:check` flagged two pre-existing files, the ignored `.github/modernize/.runtime/agent-hooks/guardModernizeDelegation.mjs` and the read-only `as-built/audits/2026-12-14-m4-review.md`.

### Review-fix live smoke

The owner confirmed `clinik-os` was stopped and Docker showed zero running owner services. The disposable `clinik-smoke` stack passed API/database and web proxy health checks on the final build. The workflows used the fake Daily provider. The evidence directory is `%TEMP%/clinik-smoke-m4-review-20261214-192446`.

| Workflow               | Result   | Output                                                                                                                                                          |
| ---------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WF-1                   | Verified | `WF-1 passed.` Exit 0.                                                                                                                                          |
| WF-2                   | Verified | `1 passed (39.3s)`. Booking, reschedule and completion passed.                                                                                                  |
| WF-3                   | Verified | `1 passed (23.5s)`. Six synthetic bundles imported and the rerun found them already present. Chart access passed.                                               |
| WF-4                   | Verified | `1 passed (21.2s)`. Invitation, sign-in, waiting, participant tokens, colleague denial, chart, chat, signing, End, completion and expired-token refusal passed. |
| Video security headers | Verified | `1 passed (3.7s)`.                                                                                                                                              |
| PHI scan               | Verified | `Log 1: 642 lines, 0 matching lines`.                                                                                                                           |

`docker compose -p clinik-smoke down -v --rmi local` completed. Follow-up checks found zero `clinik-smoke` containers, volumes, networks or named images. The temporary build context was removed and the workflow logs were retained.

The final test logs, spot-revert output and 78-line `git status --short` are in `%TEMP%/clinik-m4-review-fixes-20261214`. Branch `m4-telehealth` remains uncommitted at `86ebad723d57bea298366733515c65e07298f4d3`.

## M4 · Owner browser-check fixes

| Area                               | Status                 | Evidence                                                                                                                                                                                                                           |
| ---------------------------------- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Early room closure and retry       | Verified               | The Daily request contract checks DELETE with an empty body and accepts 404. HTTP tests exercise End, cancellation, no-show, completion, conversion and post-provider races. Failed deletion leaves the database change committed. |
| Fake provider and browser          | Verified               | API tests reject non-future explicit room timestamps and missing-room tokens. The Chromium fixture receives a Daily URL while the visit reports fake mode and checks that no iframe is mounted and no external request is made.    |
| Countdown and End feedback         | Verified               | Chromium checks `Opens in 1 day 12 h`, the short `mm:ss` countdown, the deletion failure message, the absence of success text, and a successful retry.                                                                             |
| Daily provisioning                 | Verified               | Contracts cover update-first, creation on 404 and simultaneous creation. The first-join API test checks `create-room` diagnostics when creation fails. Existing-room failures log `update-room`.                                   |
| Hosted Daily deletion and ejection | Implemented-unverified | The owner's re-check is to join a synthetic call, click End, and confirm `DELETE /v1/rooms/<name>` returns HTTP 200 in the Daily log and removes the patient immediately. [D55](adr/D55-daily-rooms-and-tokens.md)                 |

### Closing assertion changes and Opus authorization

| Test and current file line                                                                                    | Old assertion                                                                           | New assertion                                                                                                                        |
| ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| [Opus R4-E1 End](../apps/api/test/http/m4-review.e2e.spec.ts#L379)                                            | One `update` and `exp` equal to the current second.                                     | One `delete` for the named room and the room is absent.                                                                              |
| [Opus R4-E1 cancellation](../apps/api/test/http/m4-review.e2e.spec.ts#L398)                                   | One `update` and `exp` equal to the current second.                                     | One `delete` for the named room and the room is absent.                                                                              |
| [Opus R4-E2 race](../apps/api/test/http/m4-review.e2e.spec.ts#L416)                                           | Captured and compared expiry during and after conversion.                               | Captures room absence during conversion and checks absence again after the stale request. The earlier credential remains refused.    |
| [Opus R4-D1](../apps/api/test/http/m4-review.e2e.spec.ts#L585), formerly lines 590–591                        | Both the HTTP 500 and timeout diagnostics expected `create-room`.                       | Those two diagnostics expect `update-room`. Their status and error name assertions and the rest of the probe are unchanged.          |
| [Daily close contract](../apps/api/test/unit/daily.spec.ts#L85)                                               | `POST` with a room expiry payload and success or 404.                                   | `DELETE` on the named room with no body and success or 404.                                                                          |
| [HTTP End failure and retry](../apps/api/test/http/m4-telehealth.e2e.spec.ts#L402)                            | Retry called room update with `exp` equal to opening time.                              | Each attempt deletes the same room name outside a transaction, and the credential is refused immediately after the successful retry. |
| [HTTP cancellation, no-show, completion and conversion](../apps/api/test/http/m4-telehealth.e2e.spec.ts#L440) | A failed room update preserves the state change, then a token request expires the room. | A failed deletion preserves the state change, then the token request issues the second deletion for that room.                       |
| [HTTP races](../apps/api/test/http/m4-telehealth.e2e.spec.ts#L486)                                            | The last provider call updates expiry after the stale response.                         | The last provider call deletes the named room after the stale response.                                                              |
| [Browser End feedback](../apps/web/test/unit/m4-web.spec.tsx#L283)                                            | The doctor saw “The call has ended.” after the failed request.                          | The doctor sees “New joins are closed.” with a failure message and a retry button. Success text appears after retry succeeds.        |

Opus's other assertions and review files, the frozen baseline, and the migration files are unchanged.

### Owner browser-check spot-reverts

Each mutation was applied in memory to one source file, including during the Chromium fixture bundle build. The acceptance assertion failed with exit 1. The matching before and after SHA-256 values verify that the original bytes stayed in the worktree.

| Spot-revert                                              | Source SHA-256 before and after                                    | Mutated source SHA-256                                             | Failing output                                                                        |
| -------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| Restore the past-expiry room update in place of deletion | `94d6842da869f45633eb4f465097f18a3709f76b959865a96c4bbfff107e55dc` | `e7338805498162b1ac6db3fd493565032edf176fd036a1e917c36aa6a9db53ec` | Expected 204 No Content on End retry, got 503 Service Unavailable.                    |
| Allow a past `exp` in the fake                           | `a9096db3e6ef99b469e1129d3980415ca56ca1aaae4f1cb367d636497d170b2d` | `9bf617639505d5a4eb927d5d7516552cac55c91d1c4e9db48e761a010e384d05` | The promise resolved with `undefined` instead of rejecting.                           |
| Let the token URL alone render the iframe                | `89d532b9f8cec622c9f52e81fc78c423b7b9a5ff3537371bd2d46ea0b9620b4b` | `4d0c6f9f8efa1aed2333f8014a10496b92cec13443322dee846a1b63260815ff` | Expected `Video unavailable (test mode)` to be visible. The locator found no element. |
| Confirm call closure before a successful End response    | `35a372539e8d052584a6ce2392867f7af6f34776c27bf0e49349666a20bceafc` | `b86c504f3d0e373b92b963826cc86a358d7914f4af98642e747b34b36a942f07` | Expected `New joins are closed.` after End failure. The locator found no element.     |

### Owner browser-check local verification

- Two full `pnpm test` runs passed on 14 December 2026, at 23:29:59 and 23:42:14 IST. Each passed 805 API tests across 74 files and 177 web tests across 20 files. All 19 tracked non-documentation paths matched the final source SHA-256 fingerprint. The PHI scan found zero matches in each 5,042-line test log.
- `pnpm lint`, `pnpm typecheck`, `pnpm boundary:check`, `pnpm build` and `git diff --check` passed. The build regenerated the OpenAPI document and TypeScript client byte-identically. The focused checks passed 43 API tests and 14 web tests.
- Prettier passed on changed files. Workspace `pnpm format:check` flagged the pre-existing `.github/modernize/.runtime/agent-hooks/guardModernizeDelegation.mjs` and the read-only `as-built/audits/2026-12-14-m4-review.md`.

### Owner browser-check live smoke

The owner confirmed `clinik-os` was stopped. The workflows ran on the disposable `clinik-smoke` stack with fake Daily. The smoke images used the final compiled artifacts and cached runtime layers. The evidence is in `%TEMP%/clinik-smoke-owner-m4-20261214-231722`.

| Check                     | Status   | Output                                                                                                                                                                                                 |
| ------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| WF-1                      | Verified | `WF-1 passed.`                                                                                                                                                                                         |
| WF-2                      | Verified | `1 passed (38.1s)`                                                                                                                                                                                     |
| WF-3                      | Verified | `1 passed (52.4s)`                                                                                                                                                                                     |
| WF-4                      | Verified | `1 passed (38.5s)` with booking, linking, both joins, chat, chart, signing, End, completion and token refusal.                                                                                         |
| Video security headers    | Verified | `1 passed (5.8s)`. The build supplied a Daily hostname and explicit fake mode. The live room documents blocked Daily frames.                                                                           |
| Fresh host template       | Verified | An unedited temporary `.env.host.example` copy started the host API and web against the disposable PostgreSQL, MinIO and Mailpit. Both health checks passed and the join page sent `frame-src 'none'`. |
| Service and host PHI scan | Verified | 671 Compose service log lines, 148 host API log lines and four host web log lines. Zero matching lines in each.                                                                                        |

The host processes stopped and `docker compose -p clinik-smoke down -v --rmi local` completed. The disposable project had zero remaining containers, volumes, networks and named images.

The full test logs, spot-revert output and 25-line `git status --short` are in `%TEMP%/clinik-m4-owner-browser-fixes`. The worktree has uncommitted changes on `m4-telehealth` at `b32230ffff19a9fd856fc15052ce2fd8cba2387e`.

## M4 · Browser-check fixes review round · 2026-12-15

| Area                                        | Status   | Evidence                                                                                                                                                                                                                                                     |
| ------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| F4-01 no recreated room                     | Verified | The API tests force 20 races each for End, conversion and cancellation. The wire log shows no create after deletion and the earlier credential stays refused. The Opus probes also cover a failed reconcile and subsequent cleanup.                          |
| F4-02 production fake refusal               | Verified | The compiled API exited 1 before connecting and logged only `fields: ["DAILY_MODE"]` for the invalid setting. Production with missing credentials also fails configuration.                                                                                  |
| F4-03 ended room                            | Verified | Chromium reloads the completed visit and sees “This call has ended” with no End call button. API tests verify repeated End and End after ineligible staff transitions add no audit row.                                                                      |
| F4-04 staff success and deletion retry      | Verified | Cancel, no-show, completion and conversion return success despite a provider deletion failure, log a warning and retry on the next refused token. Chromium shows the video appointment as cancelled.                                                         |
| F4-05 room timestamp and earlier reschedule | Verified | The contracts cover omitted and future `nbf`, reject null, and preserve a previous future value on omission. A reschedule that moves the gate into an open window rotates the room name and retries deletion of the old name before admitting a participant. |
| Migration 0012                              | Verified | Up/down/up on populated 0011 retained the existing room name, backfilled the creation claim and restored both columns. Migration 0011 is unchanged.                                                                                                          |

### Authorized Opus changes

| Current file and line                                                               | Old                                                                                               | New                                                                                                                           |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| [Daily simulator room shape](../apps/api/test/http/m4-fixes-review.e2e.spec.ts#L49) | `nbf` was required in the simulated room shape.                                                   | `nbf` may be absent.                                                                                                          |
| [Daily simulator validation](../apps/api/test/http/m4-fixes-review.e2e.spec.ts#L74) | An explicit `nbf: null` passed validation.                                                        | An explicit `null` is invalid.                                                                                                |
| [Daily simulator update](../apps/api/test/http/m4-fixes-review.e2e.spec.ts#L86)     | The submitted properties replaced the entire room configuration.                                  | Submitted fields override prior settings. Omitted fields keep their prior values.                                             |
| [Daily simulator join](../apps/api/test/http/m4-fixes-review.e2e.spec.ts#L110)      | Only a numeric time that had elapsed or legacy null admitted joins.                               | A new room with no `nbf` admits joins within its expiry. The existing join assertions stay as written.                        |
| [Room contract](../apps/api/test/http/m4-fixes-review.e2e.spec.ts#L283)             | The first open-window room payload contained `nbf: null`.                                         | The exact expected payload has no `nbf`. Separate local contracts verify that a future timestamp is sent.                     |
| [F4-R1](../apps/api/test/http/m4-fixes-review.e2e.spec.ts#L352)                     | The wire log showed creation and token mint after deletion. The old credential became admissible. | A racing token is refused, the wire log has no create or mint, and the previous credential stays refused.                     |
| [F4-R2](../apps/api/test/http/m4-fixes-review.e2e.spec.ts#L392)                     | Failed reconciliation left the recreated room and the old credential usable.                      | The room stays absent through the failure, the old credential stays refused, and the next token request retries deletion.     |
| [Fake-provider fixture](../apps/api/test/http/m4-fixes-review.e2e.spec.ts#L451)     | Usable-room fixtures used `nbf: null`, and invalid-expiry fixtures also supplied null.            | The helper omits undefined `nbf`; usable-room and expiry-only cases omit it. The null-input case explicitly checks rejection. |
| [F4-C1](../apps/api/test/http/m4-fixes-review.e2e.spec.ts#L524)                     | Production fake loaded successfully.                                                              | Configuration throws with `DAILY_MODE`. The compiled startup check separately verifies field-only logging.                    |
| [F4-W3](../apps/web/test/unit/m4-fixes-review.spec.tsx#L217)                        | A recently opened ended visit offered an End button.                                              | The ended message is visible and there is no End button or End request.                                                       |

The production-fake assertion in [Sol's Daily test](../apps/api/test/unit/daily.spec.ts#L186) now expects a configuration error. The host-template assertion uses development mode. The audit report, earlier and otherwise unrelated Opus tests, and migration 0011 were untouched in this round.

### Review-round spot-reverts

The mutations ran in memory. Each isolated test exited 1 at its acceptance assertion, with the same worktree SHA-256 before and after.

| Change removed                  | Source SHA-256 before and after                                    | Mutated source SHA-256                                             | Failing output                                                                                                              |
| ------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| F4-01 creation guard            | `2980a438c3f4972e459dc04b792639c73a559a8cdd18dc30c3d56c7cbfa3477e` | `85dff88293f67876889e59278452014f48d465c91065de1c71bbfb34ed9b6b81` | The request log had five operations instead of three. It added `POST /v1/rooms` and `POST /v1/meeting-tokens` after DELETE. |
| F4-02 production fake refusal   | `40961ef6f19b7a78f8119f5e78b37f4854cfd397ba7a32007d80118c688cba26` | `a37ca0b8b059f2cf99d837f0b5334b4f64b2b67bd022a5e7b64f7dd986bc0332` | Expected production configuration to throw. It returned successfully.                                                       |
| F4-05 omitted open-window `nbf` | `2980a438c3f4972e459dc04b792639c73a559a8cdd18dc30c3d56c7cbfa3477e` | `081e4e6425379eaa9fd63292d5485e1482cad417697bca5ec1f56dbacb44c0be` | Expected 200 OK on the first join, got 503 Service Unavailable after the simulator rejected null.                           |

### Review-round local checks

- Both full `pnpm test` runs passed on 15 December 2026 at 00:54:59 and 01:02:04 IST. Each passed 824 API tests across 75 files and 183 web tests across 21 files. All 28 non-documentation paths matched the final source fingerprint. The two 5,610-line test logs had zero PHI matches.
- Focused verification passed 63 API and migration tests and 16 web tests, including the protected Opus suites. Both 0012 files use LF line endings.
- `pnpm lint`, `pnpm typecheck`, `pnpm boundary:check`, `pnpm build` and `git diff --check` passed. OpenAPI and the TypeScript client regenerated byte-identically.
- Scoped Prettier passed. Workspace `pnpm format:check` still flags the pre-existing ignored `.github/modernize/.runtime/agent-hooks/guardModernizeDelegation.mjs` and the protected review report.

### Review-round live smoke

Docker confirmed that `clinik-os` was stopped. The disposable `clinik-smoke` run used the final compiled artifacts, cached runtime layers and fake Daily. The evidence is in `%TEMP%/clinik-smoke-browser-review-m4-20261215-004827`.

| Check                  | Status   | Output                                                                                                                           |
| ---------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------- |
| WF-1                   | Verified | `WF-1 passed.`                                                                                                                   |
| WF-2                   | Verified | `1 passed (29.1s)`                                                                                                               |
| WF-3                   | Verified | `1 passed (24.8s)`                                                                                                               |
| WF-4                   | Verified | `1 passed (21.7s)` through both participant joins, End, completion and expired-token refusal.                                    |
| Video security headers | Verified | `1 passed (2.6s)`                                                                                                                |
| Fresh host template    | Verified | The API and web passed health checks, the join page blocked Daily frames and the worker logged `pg-boss worker process started`. |
| PHI scan               | Verified | 640 Compose service lines, 148 host API lines, four host web lines and five host worker lines. Zero matches.                     |

The host processes stopped and `docker compose -p clinik-smoke down -v --rmi local` completed. The follow-up check found zero disposable containers, volumes, networks or named images.

The full test logs, spot-revert output, startup log and 35-line `git status --short` are in `%TEMP%/clinik-m4-browser-review-20261215`. The worktree remains uncommitted on `m4-telehealth` at `b32230ffff19a9fd856fc15052ce2fd8cba2387e`.

## M5 · Billing, payments, insurance claims and Stripe · 2026-12-15

Baseline `da0373acd270d61f3c567fc1a180971658e2ed37`, branch `m5-billing`, uncommitted.

| Area                                             | Status                 | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------ | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Migration 0013                                   | Verified               | Up/down/up from a populated 0012. The suite also checked FORCE RLS, owner and grants, no worker access, R4, R5, R6, totals CHECKs, the claim own-policy FKs, the livemode CHECK and the appointment service-code FK. 0013 rolled back and reapplied on the live `clinik-smoke` stack. [Migration test](../apps/api/test/db/m5-billing.int.spec.ts)                                                                                          |
| Service codes, invoices, manual payments, claims | Verified               | Nine HTTP tests passed: catalogue, builder and issue, validation, overpayment audit, concurrent payments and the stale-snapshot guard, void rules, claims and timeline, `POLICY_NOT_FOR_PATIENT`, doctor and out-of-branch 403, and cross-tenant 404 on every route. [Billing HTTP](../apps/api/test/http/m5-billing.e2e.spec.ts)                                                                                                           |
| Totals, transitions and the Stripe startup guard | Verified               | Unit tests passed for integer totals, INR formatting, payment rules, invoice and claim transition maps, the `sk_test_`/`pk_test_`/`whsec_` guard, refusal of the fake in production, empty Compose values and field-name-only logs. [Unit tests](../apps/api/test/unit/m5-billing.spec.ts)                                                                                                                                                  |
| Portal checkout and webhook                      | Verified               | Twelve HTTP tests passed. They cover portal route enumeration and IDOR, checkout idempotency, the pool probe (no connection held during the provider call), `BALANCE_CHANGED` and provider failure, valid and invalid signatures, event dedupe, out-of-order 503, mismatches, livemode, organization mismatch and `refund_due`. [Stripe HTTP](../apps/api/test/http/m5-stripe.e2e.spec.ts) · [D60](adr/D60-portal-checkout-and-webhooks.md) |
| RBAC and D25 sweep                               | Verified               | The permission oracle, route enumeration, CSRF exemption for the webhook only and 18 billing route cases in the tenancy sweep passed.                                                                                                                                                                                                                                                                                                       |
| Billing web                                      | Verified               | Six Chromium tests passed: builder live totals, payment and void, claim timeline, dashboard widget, portal pay with polling, and unsafe checkout URL. Contract scans passed for checkout URLs, titles and PHI, and problem-code mapping. [Web tests](../apps/web/test/unit/m5-web.spec.tsx)                                                                                                                                                 |
| Live WF-1–WF-5                                   | Verified               | All five workflows passed on a fresh `clinik-smoke` stack with fake Daily and fake Stripe after the owner confirmed `clinik-os` was stopped. [WF-5](../apps/web/test/wf5-compose-smoke.spec.ts)                                                                                                                                                                                                                                             |
| Real Stripe test-mode round trip                 | Implemented-unverified | Not run: tests and CI never call Stripe. [Backlog](BACKLOG.md) · [Local setup](LOCAL_DEV_NOTES.md#stripe-test-mode)                                                                                                                                                                                                                                                                                                                         |
| D9 automatic draft invoices                      | Missing                | Deferred by the owner. [D62](adr/D62-defer-auto-draft-invoices.md)                                                                                                                                                                                                                                                                                                                                                                          |

### M5 local checks

- `pnpm lint`, `pnpm typecheck`, `pnpm boundary:check`, `pnpm build`, `git diff --check` and `pnpm audit --prod` (no known vulnerabilities) passed. The build regenerated the OpenAPI snapshot and client byte-for-byte. Prettier passed on all 521 tracked and new files. `pnpm format:check` also reports the pre-existing, git-ignored `.github/modernize/.runtime/agent-hooks/guardModernizeDelegation.mjs`.
- The first `pnpm test` run passed all 876 API tests in 79 files. The web suite passed 191 of 192 tests. `web-server.spec.ts` "exits before preparing Next when the compiled server has no storage origin" timed out under load: its 5-second startup child was killed (`status null`). The test passed in three consecutive isolated runs. M5 does not change the custom web server.
- The second `pnpm test` run had the same result: 876 of 876 API tests in 79 files, and 191 of 192 web tests with the same `web-server.spec.ts` timeout. Run on its own, the web suite passed all 192 tests in 22 files twice, and 183 tests in 21 files without `m5-web.spec.tsx`. The timeout occurs only when the web suite starts right after the API suite. The child imports `next` before it checks the storage configuration, and the test allows 5 seconds. A lazy `next` import in `server.ts` would remove the race. That file is outside the M5 scope, so this is left for the owner. **Status of the full `pnpm test` command: Partial.**
- The PHI scan found zero matching lines in the full test logs and in the live smoke logs. The scanner now includes the WF-5 patient, the fixture customer email and Stripe secret and signature patterns.

### M5 live smoke · 2026-12-15

The run used freshly built `clinik-smoke` images on subnet 172.29.0.0/24 with `STRIPE_MODE=fake` and a synthetic webhook secret. The first attempt passed WF-1 and WF-4. WF-2 and WF-3 skipped because `GITHUB_ACTIONS` was not set. WF-5 stopped when the spec tried to verify an already verified, staff-registered patient (409). After that spec fix, the stack was reset to fresh volumes and every workflow passed:

```text
WF-1 passed.
Auth form and security headers: 31 passed (23.1s)
WF-2: 1 passed (41.2s)
WF-3: 1 passed (36.7s), six Synthea bundles, zero inserts on rerun
WF-4: 1 passed (31.1s)
WF-5 catalogue, invoice issue and partial payment passed
WF-5 checkout, tampered and replayed webhooks, and webhook-only settlement passed
WF-5: 1 passed (20.3s)
Stack log: 750 lines, 0 matching lines
```

Cleanup with `docker compose -p clinik-smoke down -v --rmi local` left zero `clinik-smoke` containers, volumes, networks or images. The owner stack remained stopped.

### M5 spot reverts

Each guard was changed, its focused test failed, and the file was restored byte for byte (sha256 matched before and after).

| Guard                                        | Failing test with the revert                                                                     |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Webhook signature check                      | `rejects a missing, tampered, wrong-secret or expired signature with 400`: expected 400, got 200 |
| Event-ID dedupe                              | `absorbs replays`: two rejection audits instead of one                                           |
| Amount, currency and session verification    | `records … mismatches`: invoice became `paid`                                                    |
| R4 `invoices_guard`                          | `R4: issued invoices … are frozen`: the raw UPDATE succeeded                                     |
| `amount_paid` never decreases (UPDATE guard) | `serializes concurrent payments … paid never decreases`: the stale payment applied               |
| Claim own-policy FK                          | `claims must reference the invoice patient own policy`: the INSERT succeeded                     |
| `sk_test_` startup guard                     | `accepts test keys only`: `sk_live_` was accepted                                                |
| Portal ownership check                       | `enumerates the D60 portal routes … 404s another patient`: got 200                               |

## M5 review fixes · 2026-12-19

Fixes for the [M5 review](audits/2026-12-15-m5-review.md), on branch `m5-billing`, uncommitted. These results replace the Partial full-test status and the web-server timeout recorded above.

| Finding      | Status   | Result                                                                                                                                                                                                                                                              |
| ------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R5-01        | Verified | Invoice and claim numbers keep every digit. Tested at 1,000,000, 1,000,005 and 9,999,999,999.                                                                                                                                                                       |
| R5-02, R5-05 | Verified | One open Checkout session per invoice: reused for the same balance, expired at Stripe and replaced otherwise. A key reused after 24 hours settles through its webhook. The return page text is accurate.                                                            |
| R5-03        | Verified | A paid session that fails our checks is `failed` with `needs_refund` and audited. `failed` is terminal.                                                                                                                                                             |
| R5-04        | Verified | The builder's own suites now cover the three concurrency safeguards. See the mapping below.                                                                                                                                                                         |
| R5-06        | Verified | One audit row per rejected event ID, including parallel deliveries.                                                                                                                                                                                                 |
| R5-07        | Verified | An insurer payment above the approval is recorded, reported as `overpaidMinor` on the claim and audited.                                                                                                                                                            |
| R5-08        | Verified | An invalid success or cancel URL stops startup and the log names the field only.                                                                                                                                                                                    |
| R5-09        | Verified | The review probe R5-C3 covers cross-tenant portal access and passes unchanged.                                                                                                                                                                                      |
| R5-10        | Verified | The existing-test changes are listed below.                                                                                                                                                                                                                         |
| R5-11        | Verified | `payments_claim_invoice_fkey` ties an insurance payment to its claim's invoice.                                                                                                                                                                                     |
| R5-12        | Verified | Balances below ₹0.50 or above ₹99,99,999.99 are refused before any Stripe call. Stripe itself was not called. [D60](adr/D60-portal-checkout-and-webhooks.md#online-limits)                                                                                          |
| `server.ts`  | Verified | The storage configuration is checked before Next is loaded.                                                                                                                                                                                                         |
| Live WF-1–5  | Verified | On a disposable `clinik-smoke` stack: 0013 down and up, then WF-1 to WF-5 and 31 of 31 header and auth-form tests passed, with fake Daily and fake Stripe. The PHI scan of 889 service log lines found 0 matches. Teardown left no containers, volumes or networks. |

The real Stripe test-mode round trip remains Implemented-unverified. Expiring and reusing sessions is tested against the fake and a mocked Stripe client only.

### M5 review-fix checks

- Two consecutive `pnpm test` runs on the final code passed: 920 of 920 API tests in 81 files and 198 of 198 web tests in 23 files, both times.
- Migration 0013 passed up/down/up from a populated 0012, including the new constraints and index. Both files use LF.
- `pnpm lint`, `pnpm typecheck`, `pnpm boundary:check`, `pnpm build`, `git diff --check` and `pnpm audit --prod` (no known vulnerabilities) passed. The build regenerated the OpenAPI snapshot and client byte for byte. `pnpm format:check` reports only the git-ignored `guardModernizeDelegation.mjs`.
- The PHI scan found zero matching lines in both full test logs.

### M5 review-fix spot reverts

Each guard was removed, its test failed, and the file was restored with the same sha256.

| Guard removed                             | Failing test                                                                                                                                                                      | Review probe |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| Untruncated numbers (R5-01)               | `numbers invoices and claims past six digits`: `INV-100000`                                                                                                                       | R5-M5        |
| New payment per reused key (R5-02)        | `replaces an expired session`: 409 instead of 201                                                                                                                                 | R5-C2        |
| `failed` is terminal (R5-03)              | `keeps a failed payment terminal`: `succeeded`                                                                                                                                    | R5-W3        |
| Webhook payment row lock (SR1)            | `settles one session once when two event ids are processed at the same time`: paid 200,000 for 100,000                                                                            | R5-W2        |
| Checkout insert conflict handling (SR2)   | `answers concurrent checkouts with one key`: 500                                                                                                                                  | R5-C1        |
| Void row lock (SR3)                       | `void racing a payment`: both succeeded                                                                                                                                           | R5-M2        |
| Checkout invoice lock                     | `leaves one open session when several keys race`: several pending sessions                                                                                                        | —            |
| Claim and invoice foreign key             | `an insurance payment must pay the invoice of its claim`: the INSERT succeeded                                                                                                    | R5-D5        |
| Configuration check before loading `next` | `web-server.spec.ts`: child killed after 5 seconds (`status null`). Forced with a preload hook that delays loading `next` by 6 seconds; the fixed file passes under the same hook | —            |

The first version of the SR1 test depended on timing and missed its revert. It now holds the invoice row until both deliveries are waiting, and caught the revert in two of two runs.

### M5 existing-test changes

Changes to tests that existed before M5, as classified in [review §3.5](audits/2026-12-15-m5-review.md#35-existing-test-changes):

| File                                           | Change                                                        |
| ---------------------------------------------- | ------------------------------------------------------------- |
| `fixtures/rbac-matrix.ts`, `rbac.spec.ts.snap` | Adds `portal.billing.read` (patient, Own)                     |
| `http/access-review.e2e`                       | Adds 18 billing routes to the enumeration                     |
| `http/tenancy-slice2-review.e2e`               | Adds 18 billing route cases and fixtures                      |
| `http/route-coverage.e2e`                      | Allows the webhook as the only public, CSRF-exempt M5 route   |
| `http/m4-review.e2e`, `unit/daily.spec`        | Adds Stripe test fixtures to production configurations        |
| `http/m4-telehealth.e2e`, `web/m4-review.spec` | Excludes `/portal/invoices`, which the M5 suites cover        |
| `web/m2a-review.spec`                          | Adds Invoices, Claims and Services to the navigation per role |

The M5 review added three probe files: [m5-review.e2e](../apps/api/test/http/m5-review.e2e.spec.ts), [m5-review.int](../apps/api/test/db/m5-review.int.spec.ts) and [m5-review.spec](../apps/web/test/unit/m5-review.spec.tsx).

With the owner's approval, eight review probes that asserted the old behavior now assert the fix: R5-W3, R5-W5, R5-M4, R5-M5, R5-C2 and R5-F1 in [m5-review.e2e](../apps/api/test/http/m5-review.e2e.spec.ts), R5-D5 in [m5-review.int](../apps/api/test/db/m5-review.int.spec.ts) and R5-UI5 in [m5-review.spec](../apps/web/test/unit/m5-review.spec.tsx).

## M5 setup fixes · 2026-12-20

Setup fixes before merge, on branch `m5-billing`, uncommitted.

| Item                                | Status   | Result                                                                                                                                                                                                                                                                                            |
| ----------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OpenAPI build without configuration | Verified | `pnpm --filter @clinik/api build` passed with an empty environment and left the snapshot byte-identical. `openapi:generate` now ignores exported variables.                                                                                                                                       |
| Compose without provider keys       | Verified | On `clinik-smoke`, with every Daily and Stripe variable empty, the API became healthy, the worker started and the web proxy answered. Empty strings already counted as unset, so only `.env.example` changed. Tests now cover this, complete keys in real mode and production refusing the fakes. |
| Structured startup failures         | Verified | The API, worker, migrator and `openapi:generate` log `step`, `errorClass`, `code`, `systemCode` and `configFields`. Command-line tools keep single codes by the owner's decision.                                                                                                                 |
| Host-run notes and backlog          | Verified | [LOCAL_DEV_NOTES](LOCAL_DEV_NOTES.md#before-starting-on-the-host) · [BACKLOG](BACKLOG.md)                                                                                                                                                                                                         |
| Live WF-1 to WF-5                   | Verified | All passed on `clinik-smoke` with fake Daily and fake Stripe, with 0013 down and up and 31 of 31 header and auth-form tests. The PHI scan of 894 log lines found 0 matches. Teardown left no containers, volumes or networks.                                                                     |

The real Stripe test-mode round trip remains Implemented-unverified.

### M5 setup-fix checks

- Two consecutive `pnpm test` runs on the final code passed: 930 of 930 API tests in 85 files and 198 of 198 web tests in 23 files, both times. The PHI scan found 0 matches in both logs.
- `pnpm lint`, `pnpm typecheck`, `pnpm boundary:check`, `git diff --check` and `pnpm audit --prod` passed. The web build ran inside the Compose image build. `pnpm format:check` reports only the git-ignored `guardModernizeDelegation.mjs`.

### M5 setup-fix spot reverts

Each guard was removed, its test failed, and the file was restored with the same sha256.

| Guard removed                        | Failure                                                                 |
| ------------------------------------ | ----------------------------------------------------------------------- |
| Fixed generator configuration        | `openapi-generate.spec.ts`: generation exits 1 under exported variables |
| Empty `STRIPE_MODE` counts as unset  | `fresh-clone-compose.spec.ts`: `STRIPE_MODE` rejected                   |
| Empty `DAILY_DOMAIN` counts as unset | `fresh-clone-compose.spec.ts`: `DAILY_DOMAIN` rejected                  |
| `configFields` in startup logs       | `startup-config.spec.ts`: `[]` instead of the field names               |
| `LOG_LEVEL` fallback                 | `startup-config.spec.ts`: the process crashes before logging            |
| `APP_BASE_URL` parse guard           | `startup-config.spec.ts`: `[]` instead of the field names               |

### M5 setup-fix test changes

Existing assertions changed from the API's old shape (`fields`, no `systemCode`) to the new one: `startup-failure.spec.ts`, `daily.spec.ts`, `m5-billing.spec.ts`, `m3b-storage-failure.spec.ts`, `m3b-storage-bootstrap.int.spec.ts` and, with the owner's approval, the review probe R5-F1 in [m5-review.e2e](../apps/api/test/http/m5-review.e2e.spec.ts). `worker-startup-failure.spec.ts` now uses the shared `run-entry.ts` helper.

## M6 · Patient portal · 2026-12-20

| Area                                       | Status   | Evidence                                                                                                                                                                        |
| ------------------------------------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Self-registration and staff verification   | Verified | D63 and D64 HTTP checks, live Mailpit redemption, desk verification and duplicate queue.                                                                                        |
| Portal access and clinical visibility      | Verified | Route enumeration for same- and cross-clinic access, D5 projections, report signing and nine spot reverts.                                                                      |
| Booking, cancellation, video and billing   | Verified | D23 concurrent replay, D40, R5, D41, D55, D65 and live WF-4 through WF-6 with fake providers.                                                                                   |
| WF-6                                       | Verified | Live Chromium registration through paid history, Patient B refusal and near-start cancellation refusal. Axe found no serious or critical violations on the tested 360 px views. |
| Patient idle timeout of 60 minutes         | Missing  | Owner retained the existing 30 minutes. See [discrepancies](AS_BUILT.md#discrepancies-requiring-a-qualifier).                                                                   |
| Short-notice reminders and patient editing | Missing  | [Deferred](BACKLOG.md) per M6 scope.                                                                                                                                            |

See [M6 verification](M6_VERIFICATION.md) for command output, file changes, spot-revert hashes and owner browser checks.

### M6 · Local checks

- **Verified** · Two consecutive full `pnpm test` runs on identical code each passed 941 API tests across 86 files and 198 web tests across 23 files. The two 6,968-line logs and final 1,069-line smoke service log contained zero PHI scan matches.
- **Verified** · WF-1 through WF-6 passed in CI order on fresh `clinik-smoke` volumes, including 31 browser security checks. Migration 0013 rolled back and reapplied. The disposable stack, volumes and local images were removed.
- **Verified** · Lint, type checking, dependency boundaries, build, byte-identical OpenAPI/client regeneration, production audit and Git whitespace checks.
- **Partial** · Repository-wide formatting flagged the ignored `.github/modernize/.runtime/agent-hooks/guardModernizeDelegation.mjs`. All files passed when excluding that one pre-existing runtime file.

## M6 · Review fixes · 2026-12-21

| Findings              | Status   | Evidence                                                                                                                                                                                                     |
| --------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| R6-01, R6-02, R6-03   | Verified | Registration after expiry, password and token rotation, cross-clinic invitation takeover in three roles, competing invitation acceptances with one winner, disabled and verified account protection.         |
| R6-04, R6-12          | Verified | Record access labels patient portal and chat reads as Patient (self). A staff invitation can replace an inactive duplicate's link after desk verification. Chart and appointment associations remain intact. |
| R6-05, R6-06          | Verified | Builder timing spread 0.49 ms across four groups of 60. Eleven isolated negative checks failed as intended. Restored SHA-256 values matched.                                                                 |
| R6-07, R6-08          | Verified | Patient-initiated bookings count all channels. Staff can exceed the cap. Released lab results appear during open encounters.                                                                                 |
| R6-09, R6-10, R6-11   | Verified | Lost slot disappears on refresh. Patient wording, signed-in clinic enrollment and no active profile checked in Chromium. Both registration limits send Retry-After.                                          |
| Full checks           | Verified | Both final runs passed 989 API and 206 web tests. Both logs had 8,246 lines and no scanner matches. Lint, types, boundaries, build, deterministic contract generation, audit and Git whitespace passed.      |
| WF-1 through WF-6     | Verified | Final CI-order run with fake providers, 31 browser security checks and 360 px accessibility checks. No matches in 1,077 service log lines. Disposable stack removed.                                         |
| Repository formatting | Partial  | The only warning was the pre-existing ignored Modernize runtime hook. All other files passed.                                                                                                                |

See [review verification](M6_VERIFICATION.md#m6-review-fixes--2026-12-21) for amended probes, output, hashes and owner checks. [D63](adr/D63-patient-registration.md) and [D64](adr/D64-duplicate-handling.md) record the owner decisions.

## M6 · Phone input · 2026-12-21

**Verified** — Portal registration, staff patient creation and edits, and branch contact inputs accept spaces, dashes and brackets. A full international number pasted into the staff form supplies its own dial code. Blank optional numbers remain unset. The API normalizes numbers to E.164 before duplicate checks and storage.

The [format cases](../apps/api/test/unit/phone-input.spec.ts) cover valid, invalid and blank values. The [portal API test](../apps/api/test/http/m6-portal.e2e.spec.ts) checks stored values and the staff duplicate warning. [Chromium tests](../apps/web/test/unit/ui-accessibility.spec.tsx) check both registration forms and the inline error example.

**Verified** — The staff warning and duplicate list compare normalized phone values on both sides. Legacy rows retain their original formatting. [Both full runs and the two spot-reverts](M6_VERIFICATION.md#phone-normalization--2026-12-21) cover the corrected query. Each run passed 1,018 API tests and 214 web tests on the same source fingerprint.

## M7 · Demo readiness · 2026-12-22

**Final fixes after the [M7 review](audits/2026-12-22-m7-review.md) are complete. The [fresh-clone gate](M7_VERIFICATION.md#fresh-clone-gate--2026-12-24) passed on `cd1c307965cbc53d7ef4698e2c2691d82b936599`.**

| Area                                                                  | Status                    | Evidence                                                                                                                                                                                                                                                                                                                                                                        |
| --------------------------------------------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pre-commit Compose gate, WF-1 to WF-6                                 | Verified (Astra)          | Fresh `clinik-smoke` volumes, run before the `problems.ts` fix. Not rerun in the finish session.                                                                                                                                                                                                                                                                                |
| Spot-reverts D66, D67, D68, F02, F05, F08, R6-13, card, expired, demo | Verified (Astra)          | Eleven byte-exact restorations in [M7 verification](M7_VERIFICATION.md#spot-reverts).                                                                                                                                                                                                                                                                                           |
| D67 cancellation notice in the worker suite                           | Verified (finish session) | One notice sent once, inactive reminders never sent or retried, other patient's reminder sent once. 0008 rollback isolation checked.                                                                                                                                                                                                                                            |
| D68 messages for staff self-actions                                   | Verified (finish session) | `resourceData` now keeps the API's 403 code. Spot-revert failed six tests and restored byte-exact.                                                                                                                                                                                                                                                                              |
| M7 web coverage                                                       | Verified (finish session) | Registration card roles and QR, login hint, visit-listing dialogs, problem messages, 403 handling on six pages and the four F07 dates.                                                                                                                                                                                                                                          |
| Lint, types, boundaries, build, OpenAPI and client                    | Verified (finish session) | Regeneration byte-identical.                                                                                                                                                                                                                                                                                                                                                    |
| Full `pnpm test`                                                      | Verified (finish session) | One run after the fix: 1,106 API tests in 94 files and 251 web tests in 26 files, 0 PHI scan matches in 9,831 lines.                                                                                                                                                                                                                                                            |
| Review fixes F2, F3 and F4                                            | Verified (final fixes)    | Races against deactivation, parallel denials and concurrent demo setup are in builder suites. Encoded addresses are caught by the log scanner. `invoices` and `video-visits` are refused with `422 ORG_SLUG_RESERVED`.                                                                                                                                                          |
| Spot-reverts D67 org lock, D68 second connection, seed lock, F3, F4   | Verified (final fixes)    | Each failed a builder suite and was restored byte-exact.                                                                                                                                                                                                                                                                                                                        |
| Owner decisions F1 and F5                                             | Recorded                  | F1 is in [D67](adr/D67-inactive-charts.md). F5, the m5-web time-zone change, is authorized.                                                                                                                                                                                                                                                                                     |
| Two final full `pnpm test` runs                                       | Verified (final fixes)    | Both exit 0 on one source fingerprint: 1,142 API tests in 97 files and 252 web tests in 26 files. 0 PHI scan matches in 10,280 lines per log.                                                                                                                                                                                                                                   |
| Fresh-clone gate                                                      | Verified (fresh clone)    | Commit `cd1c307965cbc53d7ef4698e2c2691d82b936599`, fresh `clinik-smoke` volumes: migration down/up, WF-1, 31 browser security checks and WF-2 to WF-6. §0.2 security suites: 810 API tests in 59 files. `demo:setup` twice, the second adding zero. 0 PHI scan matches. This was the second attempt. The first stopped at startup: Windows reserved port 5432, no workflow ran. |
| CI run                                                                | Missing                   | Owner adds the URL after the PR's CI run.                                                                                                                                                                                                                                                                                                                                       |

See [final fixes](M7_VERIFICATION.md#final-fixes--2026-12-23) and [finish session](M7_VERIFICATION.md#finish-session--2026-12-22) for hashes, test changes and output.

## UI redesign · 2026-12-24

[D71](adr/D71-ui-redesign.md) covers the design, the dashboard data rules and what was left out. Branch `m8-uiredesign`. The owner committed Parts A to C as `8d52f4a` and `e0db39b`. The three later layout fixes are uncommitted. The final results below include them.

| Area                                                                   | Status   | Evidence                                                                                                                                                                                                                                                                                                                                                                              |
| ---------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Landing page, sidebar, platform shell, Dashboard and Today             | Verified | Chromium tests in `ui-redesign.spec.tsx` (62 in all), with axe checks at 390 and 1440 px. The owner reviewed the screenshots.                                                                                                                                                                                                                                                         |
| Every other clinic, patient portal, platform and sign-in page          | Verified | Existing web tests pass. New tests cover the visit workspace, video room, portal home, invoices, claims, patients and calendar. Before the last three fixes, 240 page loads with synthetic responses at 360, 390, 768 and 1440 px had no sideways scroll, no target under 44 px and no outside request. The visit workspace, video room and Dashboard were measured again after them. |
| Sticky call panel, sticky SOAP note and phone diagnosis picker         | Verified | Browser tests at 1440, 1024, 390 and 360 px. The Daily frame stays the same element, does not move in the document and loads once.                                                                                                                                                                                                                                                    |
| Dashboard data rules                                                   | Verified | Known visits near midnight in a browser outside India, a 31-day month with a clock change, a week across two months, null visit modes, no request without access and `unpaid=true` on the invoice request.                                                                                                                                                                            |
| Role access                                                            | Verified | The clinic links for every staff role, and every pair of roles, are the same before and after, with and without the platform administrator flag. Only the order and grouping changed.                                                                                                                                                                                                 |
| Spot-reverts                                                           | Verified | Seventeen, each failing its test and restored byte-exact. They cover the dashboard rules, the unpaid filter, stacked tables, the portal tab bar, the visit columns, both sticky panels and the diagnosis picker.                                                                                                                                                                      |
| Existing tests                                                         | Verified | Only the position of Calendar changed, in five navigation lists in `m2a-review.spec.tsx`, as the owner allowed.                                                                                                                                                                                                                                                                       |
| Full `pnpm test`                                                       | Verified | Exit 0 on the final source: 1,142 API tests in 97 files and 314 web tests in 27 files. 0 PHI scan matches in 10,280 lines. Two earlier runs before the three fixes also exited 0, with 303 web tests.                                                                                                                                                                                 |
| Lint, types, boundaries, build, OpenAPI and client, `git diff --check` | Verified | All exit 0 on the final source. The OpenAPI file and generated client are byte-identical. `pnpm audit --prod` exited 0 earlier, and no dependency has changed since.                                                                                                                                                                                                                  |
| `pnpm format:check`                                                    | Partial  | Every project file passes. The command exits 1 on one git-ignored tool file, `.github/modernize/.runtime/agent-hooks/guardModernizeDelegation.mjs`, which is outside this work.                                                                                                                                                                                                       |
| WF-1 to WF-6 on `clinik-smoke`                                         | Verified | Fresh volumes, working tree, fake Daily and Stripe, migration down and up. Each passed on its first run. 0 PHI scan matches in 1,076 lines. The stack was removed afterwards.                                                                                                                                                                                                         |
| Browser security checks on `clinik-smoke`                              | Verified | 31 passed.                                                                                                                                                                                                                                                                                                                                                                            |
| Portal and video room on a real phone                                  | Missing  | In the [backlog](BACKLOG.md).                                                                                                                                                                                                                                                                                                                                                         |
| Sticky call panel with a real Daily call                               | Missing  | Tested with a synthetic frame. Needs the owner's Daily account, see [D70](adr/D70-demo-gate.md).                                                                                                                                                                                                                                                                                      |
| CI run                                                                 | Missing  | Follows the owner's push.                                                                                                                                                                                                                                                                                                                                                             |

## Performance slice, Part A · 2026-12-28

[D72](adr/D72-chart-pages.md) covers the chart limits, the pages for older records and the tenant access query. Based on master `2a2522c`.

| Area                                         | Status   | Evidence                                                                                                                                                                                                                                                             |
| -------------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Chart limits and pages for older records     | Verified | 21 HTTP tests in [m8-chart-pages.e2e.spec.ts](../apps/api/test/http/m8-chart-pages.e2e.spec.ts): page boundaries, equal and microsecond-apart times, a record that arrives between pages, other clinics, other roles, unassigned doctors and one audit row per page. |
| Complete allergies, problems and medications | Verified | 130 of each are returned by the API and 30 of each are shown in both screens.                                                                                                                                                                                        |
| Largest seeded chart                         | Verified | 53,029 bytes and 95 ms, from 566,995 bytes and 147 ms (median of 10). [m3-audit.e2e.spec.ts](../apps/api/test/http/m3-audit.e2e.spec.ts) follows the cursor through every stored visit.                                                                              |
| Show older results and Show older visits     | Verified | 8 Chromium tests in [m8-chart-web.spec.tsx](../apps/web/test/unit/m8-chart-web.spec.tsx) for the chart page and the video side panel.                                                                                                                                |
| Tenant access query                          | Verified | One query, 10 statements per simple GET instead of 12. A removed member or role is refused on the next request.                                                                                                                                                      |
| `database/seed` left out of images           | Verified | The API, worker, migrate and web images build without it. The API and web images hold no file from it.                                                                                                                                                               |
| Broken-rule checks                           | Verified | 20 API rules and 9 web rules were changed in memory. Each made a test fail.                                                                                                                                                                                          |
| Full `pnpm test`                             | Verified | Two runs in a row exited 0 with 1,165 API tests in 98 files and 322 web tests in 28 files, none skipped. The run before them failed once: Docker took more than 10 seconds to publish a port for `roles.int.spec.ts`. That file then passed alone.                   |
| Existing tests                               | Verified | Route lists and permission lists gained the four routes, chart fixtures gained the two cursors, and the seeded chart test now expects 20 visits plus pages. The owner approved each edit.                                                                            |

## Performance slice, Part B · 2026-12-28

[D72](adr/D72-chart-pages.md) covers these changes too.

| Area                                                                          | Status   | Evidence                                                                                                                                                                                                                                                                                          |
| ----------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Patient name beside the MRN                                                   | Verified | One HTTP test: the four chart and visit reads return the name and write one audit row each. Refused reads, older pages, the video session read, API logs and audit rows never hold it. Six Chromium tests cover the three screens, the tab title, URL, browser storage and a long name at 360 px. |
| Migration guard                                                               | Verified | Eight tests on a temporary Git repository. Against `2a2522c` it reports 28 existing files unchanged. The CI step itself has not run.                                                                                                                                                              |
| Test type check                                                               | Verified | 0 errors in 154 test files, from 183. `pnpm typecheck:test` fails on a planted error in either app. The CI step itself has not run.                                                                                                                                                               |
| Mailpit pinned                                                                | Verified | v1.34.0 by version and digest. The smoke stack ran that version.                                                                                                                                                                                                                                  |
| End call stays in view                                                        | Verified | Five Chromium tests at 1440 by 900, 1024 by 768 and 1440 by 480 px. The frame is the same element, never moves and loads once, also when End call fails. Tested with a synthetic frame, not a real Daily call.                                                                                    |
| Broken-rule checks                                                            | Verified | 4 API, 13 web and 7 guard rules were changed. Each made a test fail.                                                                                                                                                                                                                              |
| Existing tests                                                                | Verified | 21 files had type-only edits and compile to the same code as before. 9 had the edits the owner approved, 3 of them type edits as well. No test name disappeared: API 1,142 to 1,174 and web 314 to 333 since `2a2522c`.                                                                           |
| Lint, types, boundaries, build, Prettier on touched files, OpenAPI and client | Verified | All exit 0. Regeneration is byte-identical.                                                                                                                                                                                                                                                       |
| Full `pnpm test`                                                              | Verified | Two runs in a row exited 0 with 1,174 API tests in 99 files and 333 web tests in 28 files, none skipped. Before them, three of four runs failed on a time limit in an existing web test file, because the new browser tests added load. The web suite now runs at most six files at once.         |
| WF-1 to WF-6 on `clinik-smoke`                                                | Verified | Fresh volumes, working tree, fake Daily and Stripe, migration down and up. All passed. 0 PHI scan matches in 1,084 lines. The stack was removed.                                                                                                                                                  |
| Browser security checks on `clinik-smoke`                                     | Verified | 31 passed.                                                                                                                                                                                                                                                                                        |
| CI run                                                                        | Missing  | Follows the owner's push.                                                                                                                                                                                                                                                                         |

## Review and UI fixes · 2026-12-28

[D73](adr/D73-review-fixes-and-reactivation.md) covers this slice, with amendments to [D67](adr/D67-inactive-charts.md) and [D72](adr/D72-chart-pages.md). Based on master `6bbf336`. The owner committed it as `b5af96d`.

| Area                                                                          | Status   | Evidence                                                                                                                                                                                                                                                      |
| ----------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Older labs and visits after a chart refresh                                   | Verified | Two Chromium tests in [m8-chart-web.spec.tsx](../apps/web/test/unit/m8-chart-web.spec.tsx), for the chart page and the video side panel, with the same first cursor. A failed refresh keeps the older pages, and nothing older is read until the doctor asks. |
| Migration check                                                               | Verified | 16 tests on temporary Git repositories, including the shell step that CI runs on a push. The step itself has not run on GitHub.                                                                                                                               |
| End call error in the sticky card                                             | Verified | Chromium at 1440 by 400, 1024 by 400 and 1024 by 768 px, also with wider letters. Every line is in view and uncovered, and the frame does not move or reload. Tested with a synthetic frame.                                                                  |
| Log checks in the M3 suites                                                   | Verified | Both tests now read the logger's own stream and first find a known request in it.                                                                                                                                                                             |
| Ways out, sign-out, bills, results and record access                          | Verified | Chromium tests in [m8-fixes-web.spec.tsx](../apps/web/test/unit/m8-fixes-web.spec.tsx), and 29 cases for the label check.                                                                                                                                     |
| Kept rows                                                                     | Verified | 51 tests in [m8-kept-rows.spec.tsx](../apps/web/test/unit/m8-kept-rows.spec.tsx). Old rows are dimmed, busy and out of reach. They never show under another clinic, patient, doctor, portal profile or user, or after a 401, 403 or 404.                      |
| Reactivate a patient                                                          | Verified | 14 HTTP tests in [m8-reactivate.e2e.spec.ts](../apps/api/test/http/m8-reactivate.e2e.spec.ts): roles, another clinic, own chart, duplicates, deceased, unclear reasons, already active, two requests at once, locks, and booking afterwards. No migration.    |
| Broken-rule checks                                                            | Verified | 12 API, 8 migration-check and 25 web rules were changed in copies or in memory. Each made a test fail. The key on the portal workspace is a second safeguard, so removing it alone fails nothing.                                                             |
| Existing tests                                                                | Verified | Changed only as the owner allowed: the new wording, the extra sign-out click, the two log tests and the route lists.                                                                                                                                          |
| Full `pnpm test`                                                              | Verified | Two runs in a row exited 0 with 1,225 API tests in 101 files and 423 web tests in 30 files, none skipped. An earlier run with both suites at once passed every test, but two web setup hooks reached their 10-second limit.                                   |
| Lint, types, boundaries, build, Prettier on touched files, OpenAPI and client | Verified | All exit 0. Regeneration is byte-identical.                                                                                                                                                                                                                   |
| Browser version                                                               | Partial  | This machine lacks the Chromium build that Playwright 1.65.1 pins (1255), so the browser tests ran on build 1260. Without a matching browser they are skipped on Windows. CI installs the pinned build.                                                       |
| Layout tests on Linux                                                         | Missing  | They leave a few pixels of room and pass with wider letters on Windows. CI runs them on Linux after the owner's push.                                                                                                                                         |
| WF-1 to WF-6 on `clinik-smoke`                                                | Verified | 2026-12-29, commit `b5af96d`, fresh volumes, fake Daily and Stripe, migration 0014 down and up. Each passed on its first run, none skipped. 0 PHI scan matches in 1,101 lines. The stack, its volumes and its images were removed.                            |
| Browser security checks on `clinik-smoke`                                     | Verified | 31 passed.                                                                                                                                                                                                                                                    |
| `clinik-os` untouched by the smoke run                                        | Verified | It had no containers. Both volumes have the same name, creation time and location before and after, and its four images have the same IDs.                                                                                                                    |
| CI run                                                                        | Missing  | Follows the owner's push.                                                                                                                                                                                                                                     |

## Email setup, portal name, discounts and button colours · 2026-12-30

[D73](adr/D73-review-fixes-and-reactivation.md) covers this too. Based on `d7e84c5`, not committed.

| Area                                                                          | Status                 | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ----------------------------------------------------------------------------- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cause of the missing emails                                                   | Verified               | The root `.env` gives `api` and `worker` `SMTP_HOST=127.0.0.1`. From both containers the app's own transport is refused there and connects to `mailpit`. DNS, network, SMTP greeting and image are healthy. [Local notes](LOCAL_DEV_NOTES.md#emails-do-not-arrive-in-mailpit)                                                                                                                                                                                              |
| Fix on the owner's machine                                                    | Implemented-unverified | The owner set `SMTP_HOST=mailpit` in `.env`, rebuilt `clinik-os` and reports that password reset works. Not checked here, because `clinik-os` was off limits.                                                                                                                                                                                                                                                                                                              |
| Network code in mail error logs                                               | Verified               | 8 tests in [mail-network-code.spec.ts](../apps/api/test/unit/mail-network-code.spec.ts), one with the real transport and a closed port. One HTTP test finds the same forgotten password answer for a known and an unknown email, and no address, token or message in the log.                                                                                                                                                                                              |
| Patient name in the portal                                                    | Verified               | Two HTTP tests in [m8-portal-name.e2e.spec.ts](../apps/api/test/http/m8-portal-name.e2e.spec.ts) and 7 Chromium tests in [m8-portal-name.spec.tsx](../apps/web/test/unit/m8-portal-name.spec.tsx): own profiles only, two profiles told apart, no old name after Switch clinic, long names at 360 px, and no name in logs, audit rows, tab title, address or storage.                                                                                                      |
| Button colours                                                                | Verified               | 4 Chromium tests. The two questions are green. Cancelling an appointment and removing a member stay red.                                                                                                                                                                                                                                                                                                                                                                   |
| Discounts on portal bills                                                     | Verified               | 6 HTTP tests in [m8-portal-discount.e2e.spec.ts](../apps/api/test/http/m8-portal-discount.e2e.spec.ts) and 12 Chromium tests in [m8-portal-bills.spec.tsx](../apps/web/test/unit/m8-portal-bills.spec.tsx): no, part and full discount, partly paid, all four screens, screen reader text and the largest amounts at 360 px. Items minus discount equal the total. The app refuses to issue a bill with a full discount, so that case is shown with a synthetic bill only. |
| Broken-rule checks                                                            | Verified               | 13 API and 16 web rules were changed in memory or in copies. Each made a test fail. The owner filter on portal links has three layers. Removing both filters in the code fails nothing, because the row-level policy still hides other users' links.                                                                                                                                                                                                                       |
| Existing tests                                                                | Verified               | Changed only as the owner allowed: `patientName` in three portal profile fixtures, `subtotalMinor` and `discountMinor` in four portal invoice fixtures, a 15-second limit for "autosaves SOAP single-flight", and the two clinic button names at the end of WF-6.                                                                                                                                                                                                          |
| Full `pnpm test`                                                              | Verified               | Two runs in a row exited 0 with 1,242 API tests in 104 files and 446 web tests in 32 files, none skipped. Before the new limit, that SOAP test had failed in two of four web runs at 5 seconds. It takes about 5 seconds alone, with and without this change.                                                                                                                                                                                                              |
| Lint, types, boundaries, build, Prettier on touched files, OpenAPI and client | Verified               | All exit 0. Regeneration is byte-identical.                                                                                                                                                                                                                                                                                                                                                                                                                                |
| API tests and a running Mailpit                                               | Partial                | Some API tests use the real mail transport on 127.0.0.1:1025. With `clinik-os` running, each full run leaves 4 synthetic messages in its Mailpit. Setting `SMTP_PORT=1` for the run avoids it.                                                                                                                                                                                                                                                                             |
| WF-1 to WF-6 on `clinik-smoke`                                                | Verified               | 2026-12-30, working tree on `d7e84c5`, fresh volumes, fake Daily and Stripe, migration 0014 down and up. All passed in one run, none skipped. 0 PHI scan matches in 1,081 lines. The stack, its volumes and its images were removed. In the run before it, WF-6 failed at its last step, because it looked for the clinic buttons without the patient's name.                                                                                                              |
| Browser security checks on `clinik-smoke`                                     | Verified               | 31 passed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `clinik-os` untouched by the smoke run                                        | Verified               | It had no containers. Both volumes have the same name, creation time and location before and after, and its four images have the same IDs.                                                                                                                                                                                                                                                                                                                                 |
| CI run                                                                        | Missing                | Follows the owner's push.                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
