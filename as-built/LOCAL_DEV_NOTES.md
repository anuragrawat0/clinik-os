# Local development notes

These notes supplement [LOCAL_DEVELOPMENT.md](LOCAL_DEVELOPMENT.md) for M1.

## Create a platform administrator

For a host run, build the workspace first and point `DATABASE_URL` at the published PostgreSQL port. Use the `clinic_app` role. The default database is `clinik_os`. Replace the placeholder with the password encoded for a URL user-info component.

```powershell
$env:DATABASE_URL = 'postgresql://clinic_app:<url-encoded-password>@127.0.0.1:5432/clinik_os'
pnpm admin:create --email admin@example.test --name "Clinic Admin"
```

Inside Compose, the API container uses `postgres:5432` and receives its `DATABASE_URL` from the API service environment. With the local database initialized, the equivalent command is:

```powershell
docker compose run --rm api node dist/cli/create-admin.js --email admin@example.test --name "Clinic Admin"
```

Enter the password on stdin. A terminal prompts twice and a pipe supplies one line. An existing email is rejected. Success prints the new user ID. [D30](adr/D30-platform-admin-cli.md) · [package.json:18](../package.json#L18) · [create-admin.ts:23](../apps/api/src/cli/create-admin.ts#L23) · [docker-compose.yml:7](../docker-compose.yml#L7) · [docker-compose.yml:86](../docker-compose.yml#L86) · [docker/Dockerfile:45](../docker/Dockerfile#L45)

Encode an `@` in a URL password as `%40`. A literal `#`, `/`, `?` or `%` can break URL parsing or decoding. For Compose, choose a URL-safe `CLINIC_APP_PASSWORD`. Compose interpolates the same value into the API URL and supplies it as the database role password during initialization. [docker-compose.yml:12](../docker-compose.yml#L12) · [docker-compose.yml:86](../docker-compose.yml#L86) · [001-roles.sh](../database/bootstrap/001-roles.sh)

| Exit code | Meaning                                                                                                           |
| --------- | ----------------------------------------------------------------------------------------------------------------- |
| 0         | User and audit row committed.                                                                                     |
| 1         | Invalid command usage, email or name, or the email already exists.                                                |
| 2         | `DATABASE_URL` is missing, stdin is missing or confirmation failed, or the password policy rejected the password. |
| 3         | Malformed database URL or failure to connect. This includes database authentication or a missing database.        |
| 4         | Unexpected bootstrap failure, including a failed runtime-role check or audit transaction.                         |

Evidence is in [create-admin.ts:68](../apps/api/src/cli/create-admin.ts#L68) and [create-admin.ts:113](../apps/api/src/cli/create-admin.ts#L113). The [bootstrap integration tests](../apps/api/test/db/admin-bootstrap.int.spec.ts#L85) cover successful startup, duplicates and rollback on audit failure.

## Start and rebuild

- After pulling, run the migrate step before `start:dev`. PostgreSQL error `42P01` means a missing migration in this startup path. With `MIGRATOR_DATABASE_URL` set to the local `clinic_migrator` connection, run `pnpm --filter @clinik/api build`, then `pnpm db:migrate`, then `pnpm --filter @clinik/api start:dev`.
- Use `docker compose up --build -d` for local startup so service images reflect the checkout. The CI startup follows the same rebuild rule. [LOCAL_DEVELOPMENT.md](LOCAL_DEVELOPMENT.md#start-the-stack), [ci.yml:69](../.github/workflows/ci.yml#L69)
- Inside Compose, set `SMTP_HOST=mailpit`. The API container's loopback reaches the API container itself. Shell variables take precedence over `.env` for Compose interpolation. Clear a stale shell override before relying on the file. [docker-compose.yml:47](../docker-compose.yml#L47), [docker-compose.yml:82](../docker-compose.yml#L82), [.env.example:24](../.env.example#L24), [M1 audit:9](audits/2026-11-28-m1-audit.md#L9)
- Before `pnpm build`, unset an inherited `NODE_ENV`. In PowerShell use `Remove-Item Env:NODE_ENV -ErrorAction SilentlyContinue`. The root build calls the API and Next build scripts. [package.json:10](../package.json#L10), [apps/web/package.json:10](../apps/web/package.json#L10)
- Mailpit loses messages when its container is recreated because the service has no persistence volume. [docker-compose.yml:47](../docker-compose.yml#L47)
- Run WF-1 in CI through the `compose-smoke` job. This is the supported WF-1 verification path. [.github/workflows/ci.yml:56](../.github/workflows/ci.yml#L56), [.github/workflows/ci.yml:151](../.github/workflows/ci.yml#L151)
- After moving the repo, run `pnpm install` from the new root to refresh local workspace links. [pnpm-workspace.yaml](../pnpm-workspace.yaml), [package.json:4](../package.json#L4)

## Swagger

Swagger exposure is disabled by default. Set `ENABLE_SWAGGER=true` or `1` in the API process environment to enable `/api/docs` and `/api/docs-json`. Use `false` or `0` to disable it. The values are case-insensitive, and any other value fails config validation. A shell export alone does not forward this flag to the Compose API service because the checked-in service environment does not pass it through. Generating the OpenAPI snapshot works with the routes disabled. [config.ts:10](../apps/api/src/core/config/config.ts#L10), [http-app.ts:51](../apps/api/src/http-app.ts#L51), [generate.ts:8](../apps/api/src/core/openapi/generate.ts#L8), [docker-compose.yml:68](../docker-compose.yml#L68)
