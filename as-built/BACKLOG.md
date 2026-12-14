# Backlog and accepted residuals

## Backlog

- **M3-F07 chart bounds and pagination.** D59 approves the full chart in the M4 call panel for the demo. Define chart bounds and audited pagination. The largest seeded chart returned 566,995 bytes in 155, 112 and 103 ms across three requests and contained 1,057 labs and 109 timeline entries. [D59](adr/D59-in-call-chart.md) · [M3 audit](audits/2026-12-14-m3-audit.md)
- **Pending portal invitations.** Show pending patient invitations after a page reload and let authorized staff revoke them from that view. [M4 review](audits/2026-12-14-m4-review.md#5-fix-list-one-sol-prompt)
- **Daily participant renaming.** Verify a supported room or token property for locking the displayed role name and check the Prebuilt controls in a browser. [M4 review](audits/2026-12-14-m4-review.md#7-owner-browser-checks)
- **Daily in-place reset of a future room gate.** Daily documents an `nbf` timestamp on room update. The reference gives no immediate reset or past-timestamp guarantee, and an omitted field preserves the gate. The app retires the old name when a reschedule brings its opening forward into the current window. Revisit an in-place reset if Daily documents one. [Daily room update](https://docs.daily.co/reference/rest-api/rooms/update-room)
- **M3-F09 check-in date limit.** Check-in currently has no date limit for demo testing. Revisit the appropriate allowed date window before M7.
- **Owner real-Daily re-check.** Join the same synthetic call as doctor and patient, click End in the doctor browser, and verify Daily logs `DELETE /v1/rooms/<name>` with HTTP 200 and the patient is removed immediately. Check that the earlier credential cannot rejoin. Also verify the recording and screen sharing controls, timed ejection, and device access. [D55](adr/D55-daily-rooms-and-tokens.md)
- **Completed in M4.** WF-1 through WF-4 passed on `clinik-smoke`. WF-4 delivered and accepted the patient invitation through Mailpit and verified a fresh sign-in. [Smoke evidence](STATUS.md#live-smoke-verification--2026-12-14)
- **Completed in the M4 review fixes.** Nonempty chat pages and refused token requests are audited. Empty polling responses do not generate clinical-read rows. [D55](adr/D55-daily-rooms-and-tokens.md)

- **F6 diagnosis authorship.** Revisit a composite encounter authorship foreign key if a future diagnosis writer cannot enforce ownership in the service. OD-3 keeps the §7 schema and service enforcement for M3a. [Review](audits/2026-12-12-m3a-review.md#3-findings)
- **F7 unsigned cancelled prescriptions.** Consider a forward migration to make unsigned cancellation terminal at the database boundary if a future writer bypasses the transition service. DATABASE_DESIGN §10 assigns transition checks to the service in this slice. [Review](audits/2026-12-12-m3a-review.md#3-findings)
- **Abandon visit.** Revisit a dedicated workflow if early-departure handling needs one. For M3a, OD-4 uses a short signed SOAP note and visit completion. [D45](adr/D45-encounter-lifecycle.md)

- **M6 clinical portal.** Apply D5 to released lab results, attachments and visit summaries when implementing portal routes. M3b establishes the staff release state. [D50](adr/D50-lab-workflow.md) · [D51](adr/D51-visit-summary.md)
- **Abandoned upload cleanup and malware scanning.** M3b deletes files rejected at confirmation. Cleanup of abandoned pending uploads and malware scanning remain deferred. [D49](adr/D49-file-storage.md)
  - Scope MinIO credentials to the storage bucket and clean up orphan objects created when a PUT link is reused after rejection. [D49](adr/D49-file-storage.md)

- Future appointments of a deactivated patient stay booked; decide whether deactivation cancels them.

- Add a test-file typecheck for the API and web tests under OD-5. The current M2 audit round keeps the existing source typecheck. [API test coverage](../apps/api/test/README.md)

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
- Pin the Mailpit image digest and add a persistence volume. The current service uses `axllent/mailpit:latest` with no persistent volume. [docker-compose.yml:47](../docker-compose.yml#L47)
- Add `GIT_SHA` to health output for build identification. The current health DTO has two fields. [health.controller.ts:8](../apps/api/src/core/health/health.controller.ts#L8)

## Accepted residuals

- **Credential links before hydration.** The original token URL is visible until the scrubber runs. Scrubbing replaces the current history entry. The original navigation URL may still be retained in browser history. The audit observed the visible URL before hydration and did not inspect the browser's global history database. [scrub-credential-url.tsx:39](../apps/web/src/components/auth/scrub-credential-url.tsx#L39), [M1 audit:138](audits/2026-11-28-m1-audit.md#L138)
- **Password-reset request timing.** The baseline records a roughly 3 ms difference between known and unknown emails. The API still returns the same accepted response, while the known-account path issues a token and audits the request in a transaction. The 3 ms figure is historical. [ARCHITECTURE §12.3 item 11](../docs/ARCHITECTURE.md#123-security-risks-to-watch), [auth.controller.ts:184](../apps/api/src/modules/identity/auth.controller.ts#L184), [auth.service.ts:225](../apps/api/src/modules/identity/core/auth.service.ts#L225)
- **Invitation acceptance status.** A live invitation can produce `422` for missing or invalid new-account credentials and `401` for an existing account without a usable matching session. This can distinguish those paths to a holder of the invitation, who can already see the invited email in preview. [invitation.service.ts:369](../apps/api/src/modules/tenancy/invitation.service.ts#L369), [invitation.service.ts:427](../apps/api/src/modules/tenancy/invitation.service.ts#L427), [invitation.service.ts:457](../apps/api/src/modules/tenancy/invitation.service.ts#L457)
