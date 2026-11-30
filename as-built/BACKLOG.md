# Backlog and accepted residuals

## Backlog

- Part B must use Combobox, Command and Popover for the country field or remove them. [Combobox](../apps/web/src/components/ui/combobox.tsx)
- Before adding 2c event handlers, add lint and test coverage that requires handlers to use `context.tx` for database work and pass it to `audit.record`. [Event bus](../apps/api/src/core/events/index.ts)
- Synchronize `doctors.display_name` when the linked user is renamed. The profile currently retains the name stored at creation after a user rename. [Doctor service](../apps/api/src/modules/scheduling/doctor.service.ts)

- Add a patient invitation acceptance path in M6 for invitations with `role='patient'`. The staff acceptance path handles staff assignments. [Invitation service](../apps/api/src/modules/tenancy/invitation.service.ts)
- Use separate accounts for platform administration and clinic staff work. The existing dual-role account model remains in place. [RBAC_MATRIX §2](../docs/RBAC_MATRIX.md#2-scope-legend)

- Recheck `lockedUntil` after acquiring the user row lock during login. The current login checks lockout before password verification and rechecks the password hash and account status inside the transaction. [auth.service.ts:141](../apps/api/src/modules/identity/core/auth.service.ts#L141), [auth.service.ts:157](../apps/api/src/modules/identity/core/auth.service.ts#L157)
- Add an emoji and astral-character regression for password length at the policy bounds. The policy counts code points. [password.service.ts:54](../apps/api/src/modules/identity/core/password.service.ts#L54)
- Require `ownsResource` or an equivalent resource-level check on Own-scoped routes from M2. The helper currently has no production caller. [access.ts:33](../apps/api/src/core/access/access.ts#L33)
- Keep patient-facing file access download-only when defining the M3 file surface. Patient upload stays out of that scope. [ARCHITECTURE §5 and §7](ARCHITECTURE.md#5-authorization-model-summary), [DEVELOPMENT_ROADMAP §M3](DEVELOPMENT_ROADMAP.md#m3--electronic-medical-records--synthea-seed-m--instruction-3)
- Consider adding the database pool waiting count to health diagnostics. The current health DTO returns `status` and `database`. [health.controller.ts:8](../apps/api/src/core/health/health.controller.ts#L8), [database.module.ts:16](../apps/api/src/core/db/database.module.ts#L16)
- Make verify-email denial auditing consistent. Invalid token attempts write a denial audit, while the rate-limit branch returns before that audit. [auth.service.ts:316](../apps/api/src/modules/identity/core/auth.service.ts#L316)
- Reconcile stale account state in a second tab after session changes. The current auth forms clear their query client's cache on success. [auth-form.tsx:50](../apps/web/src/components/auth/auth-form.tsx#L50), [session.tsx:14](../apps/web/src/features/m1/session.tsx#L14), [M1 audit m-13](audits/2026-11-28-m1-audit.md#minor)
- Evaluate moving credential tokens into URL fragments. Current links include invitation tokens in the path and reset or verification tokens in the query. [auth-mailer.ts:25](../apps/api/src/modules/notifications/auth-mailer.ts#L25), [auth-mailer.ts:83](../apps/api/src/modules/notifications/auth-mailer.ts#L83)
- Pin the Mailpit image digest and add a persistence volume. The current service uses `axllent/mailpit:latest` with no persistent volume. [docker-compose.yml:47](../docker-compose.yml#L47)
- Add `GIT_SHA` to health output for build identification. The current health DTO has two fields. [health.controller.ts:8](../apps/api/src/core/health/health.controller.ts#L8)

## Accepted residuals

- **Credential links before hydration.** The original token URL is visible until the scrubber runs. Scrubbing replaces the current history entry. The original navigation URL may still be retained in browser history. The audit observed the visible URL before hydration and did not inspect the browser's global history database. [scrub-credential-url.tsx:39](../apps/web/src/components/auth/scrub-credential-url.tsx#L39), [M1 audit:138](audits/2026-11-28-m1-audit.md#L138)
- **Password-reset request timing.** The baseline records a roughly 3 ms difference between known and unknown emails. The API still returns the same accepted response, while the known-account path issues a token and audits the request in a transaction. The 3 ms figure is historical. [ARCHITECTURE §12.3 item 11](ARCHITECTURE.md#123-security-risks-to-watch), [auth.controller.ts:184](../apps/api/src/modules/identity/auth.controller.ts#L184), [auth.service.ts:225](../apps/api/src/modules/identity/core/auth.service.ts#L225)
- **Invitation acceptance status.** A live invitation can produce `422` for missing or invalid new-account credentials and `401` for an existing account without a usable matching session. This can distinguish those paths to a holder of the invitation, who can already see the invited email in preview. [invitation.service.ts:369](../apps/api/src/modules/tenancy/invitation.service.ts#L369), [invitation.service.ts:427](../apps/api/src/modules/tenancy/invitation.service.ts#L427), [invitation.service.ts:457](../apps/api/src/modules/tenancy/invitation.service.ts#L457)
