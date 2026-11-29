# D30 — Platform administrator CLI

## Context

The M1 platform HTTP routes provision organizations and issue owner invitations. A local bootstrap command creates the first platform administrator.

## Decision

Run `pnpm admin:create --email <email> --name "<full name>"` after building the API. The command reads the password on stdin. It reads one line from a pipe and asks for confirmation on a terminal. It uses the same `PasswordService.checkPolicy` and password hashing as account creation. See [LOCAL_DEV_NOTES §Create a platform administrator](../LOCAL_DEV_NOTES.md#create-a-platform-administrator) for connection settings and exit codes.

The command connects as `clinic_app`. It inserts a new active, email-verified user with `is_platform_admin = true` and writes a system-actor `platform_admin.created` audit event in the same transaction. The HTTP API exposes the flag on the authenticated user response and provides no HTTP operation to set it.

## Consequences

An existing email, including a case variant, is rejected and the account retains its existing privileges. A failed audit insert rolls back the user insert. Success prints the new user ID.

## Supersedes

- ARCHITECTURE §6.2, Platform admin. The bootstrap command supplies the account creation path alongside the documented organization endpoints.
- LOCAL_DEVELOPMENT, Start the stack. Platform administrator bootstrap is documented in the companion local notes.

## Evidence

- [package.json:18](../../package.json#L18) invokes the built CLI. [create-admin.ts:23](../../apps/api/src/cli/create-admin.ts#L23) reads stdin and [create-admin.ts:73](../../apps/api/src/cli/create-admin.ts#L73) validates the arguments, password and runtime role. [create-admin.ts:113](../../apps/api/src/cli/create-admin.ts#L113) writes the user and audit event.
- [platform-admin.module.ts:59](../../apps/api/src/modules/platform-admin/platform-admin.module.ts#L59) defines the platform organization endpoints. [auth-profile.service.ts:25](../../apps/api/src/modules/identity/auth-profile.service.ts#L25) projects the flag. [access-review.e2e.spec.ts:573](../../apps/api/test/http/access-review.e2e.spec.ts#L573) checks the absence of a user route in the org API.
- [admin-bootstrap.int.spec.ts:85](../../apps/api/test/db/admin-bootstrap.int.spec.ts#L85) — “reads one line from stdin, creates an active verified admin and audits it in the same operation”. [admin-bootstrap.int.spec.ts:115](../../apps/api/test/db/admin-bootstrap.int.spec.ts#L115) — “exits 1 on an existing email (including case variants) without promoting it or writing audit”. [admin-bootstrap.int.spec.ts:215](../../apps/api/test/db/admin-bootstrap.int.spec.ts#L215) — “rolls back the user when the audit insert fails”.
