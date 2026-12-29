# Backlog and accepted residuals

## Backlog

- **D71 · Month calendar.** Let a click on a day open that day in the calendar. The redesign left this out of scope. [D71](adr/D71-ui-redesign.md)
- **D71 · Counts on platform pages.** The design has no statistics there because the API provides none. Counts need a reviewed endpoint first.
- **D71 · Real-phone check.** Open the portal and the video room on a phone with a home indicator. Automated tests use Chromium at phone sizes, where the safe-area insets are zero.
- **R6-14 · Pending signup at another clinic.** Repeating an unverified signup at B rotates the password but retains clinic A's chart, details and link. Consider offering B after verification or naming A in the email. Keep R6-V9 as recorded.
- **Done in the performance slice · Merged migration CI guard.** CI compares existing migrations with the pull request base commit, and since D73 with the commit before a push to master. [D72](adr/D72-chart-pages.md#docker-and-ci)
- **D67 · Branch name in the cancellation preview.** Show the branch name for each visit before deactivation or duplicate marking. The preview covers every branch but shows only the time, zone and visit mode. [D67](adr/D67-inactive-charts.md)
- **D73 · Reactivating a duplicate.** A chart marked as a duplicate by mistake cannot be reactivated in the app. Undoing it also has to consider a portal link that moved to the surviving chart. [D73](adr/D73-review-fixes-and-reactivation.md)
- **D73 · Browser cache of doctor schedules, members and the audit log.** These reads never had `gcTime: 0` and stay in memory for up to five minutes after leaving a screen. They are removed at sign-out and when the user changes. Consider the same setting there.
- **API tests that send real mail.** Some existing API tests keep the real mail transport and send to port 1025 on this PC. With Mailpit running, each full run leaves 4 synthetic messages in it. They should use a fake transport or a closed port. Until then, set `SMTP_PORT=1` for the run.
- **Two `demo:setup` runs started together.** On a slow machine the waiting run can reach the 10 s statement timeout while the first holds the setup lock. It fails before it writes anything and can be repeated. Consider a longer wait or a clear "already running" message. [M7 verification](M7_VERIFICATION.md#full-test-runs)
- **A46-F04 · Appointment picker and cancelled-visit badge.** Add both when the invoice builder supports appointment links under D62.

- **D9 automatic draft invoices.** Create a draft from the appointment's service code when an appointment completes, and offer the appointment link in the invoice builder. Deferred in M5. [D62](adr/D62-defer-auto-draft-invoices.md)
- **A9 "invoice issued" email.** Deferred beyond the M6 portal slice. Choose a delivery path consistent with reminders-only worker jobs. [D43](adr/D43-notification-delivery.md)
- **Delayed payment methods.** Handle `checkout.session.async_payment_succeeded` and `checkout.session.async_payment_failed` before enabling Stripe methods that confirm later. M5 settles `checkout.session.completed` only. [D60](adr/D60-portal-checkout-and-webhooks.md#webhook)
- **Done in M7 · Card-only Checkout.** The provider requests only cards. [D60](adr/D60-portal-checkout-and-webhooks.md)
- **Done in M7 · Checkout replay.** Recheck open, expired and complete sessions even for the same key.
- **Short-notice reminder.** Deferred beyond M6. Cover visits booked too late for the 24-hour reminder. [D43](adr/D43-notification-delivery.md)
- **Refunds.** Refund overpayments and payments with `needs_refund` (mismatched, cancelled or void-invoice Checkout payments), including the `refunded` payment status and `charge.refunded` events. M5 flags these cases and audits them. [D60](adr/D60-portal-checkout-and-webhooks.md)
- **Real Stripe CLI check.** With `STRIPE_MODE=real` and the owner's test keys, run `stripe listen`, pay an invoice with test card 4242 4242 4242 4242 from the portal, and confirm that the forwarded `checkout.session.completed` settles the invoice and a resend is a duplicate. CI and the automated tests use the fake and local signatures only. [Local setup](LOCAL_DEV_NOTES.md#stripe-test-mode)
- **Done in the performance slice · M3-F07.** The chart holds the latest 20 lab results and visits, with audited pages for older ones. [D72](adr/D72-chart-pages.md)
- **Pending portal invitations.** Show pending patient invitations after a page reload and let authorized staff revoke them from that view. [M4 review](audits/2026-12-14-m4-review.md#5-fix-list-one-sol-prompt)
- **Daily participant renaming.** Verify a supported room or token property for locking the displayed role name and check the Prebuilt controls in a browser. [M4 review](audits/2026-12-14-m4-review.md#7-owner-browser-checks)
- **Daily in-place reset of a future room gate.** Daily documents an `nbf` timestamp on room update. The reference gives no immediate reset or past-timestamp guarantee, and an omitted field preserves the gate. The app retires the old name when a reschedule brings its opening forward into the current window. Revisit an in-place reset if Daily documents one. [Daily room update](https://docs.daily.co/reference/rest-api/rooms/update-room)
- **Closed in M7 · M3-F09.** Keep check-in without a date limit for the demo under D40.
- **Owner real-Daily re-check.** Join the same synthetic call as doctor and patient, click End in the doctor browser, and verify Daily logs `DELETE /v1/rooms/<name>` with HTTP 200 and the patient is removed immediately. Check that the earlier credential cannot rejoin. Also verify the recording and screen sharing controls, timed ejection, and device access. [D55](adr/D55-daily-rooms-and-tokens.md)
- **Completed in M4.** WF-1 through WF-4 passed on `clinik-smoke`. WF-4 delivered and accepted the patient invitation through Mailpit and verified a fresh sign-in. [Smoke evidence](STATUS.md#live-smoke-verification--2026-12-14)
- **Completed in the M4 review fixes.** Nonempty chat pages and refused token requests are audited. Empty polling responses do not generate clinical-read rows. [D55](adr/D55-daily-rooms-and-tokens.md)

- **F6 diagnosis authorship.** Revisit a composite encounter authorship foreign key if a future diagnosis writer cannot enforce ownership in the service. OD-3 keeps the §7 schema and service enforcement for M3a. [Review](audits/2026-12-12-m3a-review.md#3-findings)
- **F7 unsigned cancelled prescriptions.** Consider a forward migration to make unsigned cancellation terminal at the database boundary if a future writer bypasses the transition service. DATABASE_DESIGN §10 assigns transition checks to the service in this slice. [Review](audits/2026-12-12-m3a-review.md#3-findings)
- **Abandon visit.** Revisit a dedicated workflow if early-departure handling needs one. For M3a, OD-4 uses a short signed SOAP note and visit completion. [D45](adr/D45-encounter-lifecycle.md)

- Patient idle timeout 60 min needs a reviewed change in the protected identity core.
- **Patient profile editing.** Defer changes to contact details and insurance beyond M6.
- **Interrupted activation.** A failure between committed email redemption and account activation can leave a verified login pending. Recovery from this narrow failure needs a reviewed identity workflow. Lost and expired emails are covered by re-registration under [D63](adr/D63-patient-registration.md).
- **M6 review decisions resolved.** The two Low findings needing owner decisions were R6-07 (portal-only cap counting all upcoming bookings per pending profile and clinic) and R6-08 (released labs during open encounters). Both are implemented. R6-09 through R6-11 cover slot refresh, patient-facing messages and Retry-After and are also implemented.
- **Abandoned upload cleanup and malware scanning.** M3b deletes files rejected at confirmation. Cleanup of abandoned pending uploads and malware scanning remain deferred. [D49](adr/D49-file-storage.md)
  - Scope MinIO credentials to the storage bucket and clean up orphan objects created when a PUT link is reused after rejection. [D49](adr/D49-file-storage.md)

- **Done in M7 · Inactive charts.** D67 blocks open work and cancels future scheduled and confirmed visits.

- **Done in the performance slice · Test type checking.** `pnpm typecheck:test` covers every API and web test file and runs in CI. [D72](adr/D72-chart-pages.md#docker-and-ci)

- Verify WF-2 on the owner's PR in the CI `compose-smoke` job. [WF-2](../apps/web/test/wf2-compose-smoke.spec.ts)
- Run the owner browser checklist with two independent staff sessions against a local clinic. Chromium provides automated coverage with synthetic responses. [Browser tests](../apps/web/test/unit/ui-accessibility.spec.tsx)

- Add a lint rule that flags direct pool access in event handlers and requires `audit.record` calls to receive `context.tx`. The transaction regression test already checks both. [Event-handler test](../apps/api/test/http/m2b-availability.e2e.spec.ts)
- The tenant member-role lookup and the doctor profile patch authorization lookup return internal role rows without `ORDER BY`. The callers use set or permission checks. [Member-role lookup](../apps/api/src/modules/tenancy/organization.service.ts#L121), [Doctor patch role lookup](../apps/api/src/modules/scheduling/doctor.service.ts#L193)
- The branch-name lookup used to sort auth profile roles and the schedule inputs used by the slot engine return unordered SQL rows. The role sorter and slot engine order the corresponding API outputs. [Auth profile](../apps/api/src/modules/identity/auth-profile.service.ts), [Availability service](../apps/api/src/modules/scheduling/availability.service.ts)
- Synchronize `doctors.display_name` when the linked user is renamed. The profile currently retains the name stored at creation after a user rename. [Doctor service](../apps/api/src/modules/scheduling/doctor.service.ts)

- **Completed in M4.** Patient invitation acceptance links the verified profile using the existing invitation and sign-in flow. [D57](adr/D57-patient-video-portal.md)
- Use separate accounts for platform administration and clinic staff work. The existing dual-role account model remains in place. [RBAC_MATRIX §2](../docs/RBAC_MATRIX.md#2-scope-legend)

- Recheck `lockedUntil` after acquiring the user row lock during login. The current login checks lockout before password verification and rechecks the password hash and account status inside the transaction. [auth.service.ts:141](../apps/api/src/modules/identity/core/auth.service.ts#L141), [auth.service.ts:157](../apps/api/src/modules/identity/core/auth.service.ts#L157)
- Add an emoji and astral-character regression for password length at the policy bounds. The policy counts code points. [password.service.ts:54](../apps/api/src/modules/identity/core/password.service.ts#L54)
- Require `ownsResource` or an equivalent resource-level check on newly implemented Own-scoped routes. Doctor profile and availability mutations already apply it. [ownsResource](../apps/api/src/core/access/access.ts#L47), [Availability service](../apps/api/src/modules/scheduling/availability.service.ts)
- Keep patient-facing file access download-only when defining the M3 file surface. Patient upload stays out of that scope. [ARCHITECTURE §5 and §7](../docs/ARCHITECTURE.md#5-authorization-model-summary), [DEVELOPMENT_ROADMAP §M3](../docs/DEVELOPMENT_ROADMAP.md#m3--electronic-medical-records--synthea-seed-m--instruction-3)
- Consider adding the database pool waiting count to health diagnostics. The current health DTO returns `status` and `database`. [health.controller.ts:8](../apps/api/src/core/health/health.controller.ts#L8), [database.module.ts:16](../apps/api/src/core/db/database.module.ts#L16)
- Make verify-email denial auditing consistent. Invalid token attempts write a denial audit, while the rate-limit branch returns before that audit. [auth.service.ts:316](../apps/api/src/modules/identity/core/auth.service.ts#L316)
- Reconcile stale account state in a second tab after session changes. The current auth forms clear their query client's cache on success. [auth-form.tsx:50](../apps/web/src/components/auth/auth-form.tsx#L50), [session.tsx:14](../apps/web/src/features/m1/session.tsx#L14), [M1 audit m-13](audits/2026-11-28-m1-audit.md#minor)
- Evaluate moving credential tokens into URL fragments. Current links include invitation tokens in the path and reset or verification tokens in the query. [auth-mailer.ts:25](../apps/api/src/modules/notifications/auth-mailer.ts#L25), [auth-mailer.ts:83](../apps/api/src/modules/notifications/auth-mailer.ts#L83)
- Add a persistence volume for Mailpit. The image is pinned since [D72](adr/D72-chart-pages.md#docker-and-ci). [docker-compose.yml:47](../docker-compose.yml#L47)
- Add `GIT_SHA` to health output for build identification. The current health DTO has two fields. [health.controller.ts:8](../apps/api/src/core/health/health.controller.ts#L8)

## Completed in M7

- **R6-13, R6-15 and R6-16.** End prior sessions on takeover, use staff wording for inactive patients and cover target-only relinking, verified duplicates and released labs during open visits in the builder suite.
- **A46-F14.** Clinic portal home, owner/admin registration link with Copy and QR code, and login hint.

## Accepted residuals

- **A46-F04.** Appointment cancellation leaves the linked invoice and any payment unchanged. Staff decide whether to void an eligible invoice or keep it. Cancellation alone does not flag a refund.

- **Credential links before hydration.** The original token URL is visible until the scrubber runs. Scrubbing replaces the current history entry. The original navigation URL may still be retained in browser history. The audit observed the visible URL before hydration and did not inspect the browser's global history database. [scrub-credential-url.tsx:39](../apps/web/src/components/auth/scrub-credential-url.tsx#L39), [M1 audit:138](audits/2026-11-28-m1-audit.md#L138)
- **Password-reset request timing.** The baseline records a roughly 3 ms difference between known and unknown emails. The API still returns the same accepted response, while the known-account path issues a token and audits the request in a transaction. The 3 ms figure is historical. [ARCHITECTURE §12.3 item 11](../docs/ARCHITECTURE.md#123-security-risks-to-watch), [auth.controller.ts:184](../apps/api/src/modules/identity/auth.controller.ts#L184), [auth.service.ts:225](../apps/api/src/modules/identity/core/auth.service.ts#L225)
- **Invitation acceptance status.** A live invitation can produce `422` for missing or invalid new-account credentials and `401` for an existing account without a usable matching session. This can distinguish those paths to a holder of the invitation, who can already see the invited email in preview. [invitation.service.ts:369](../apps/api/src/modules/tenancy/invitation.service.ts#L369), [invitation.service.ts:427](../apps/api/src/modules/tenancy/invitation.service.ts#L427), [invitation.service.ts:457](../apps/api/src/modules/tenancy/invitation.service.ts#L457)
