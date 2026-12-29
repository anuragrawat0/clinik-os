# Local development notes

These notes supplement [LOCAL_DEVELOPMENT.md](../docs/LOCAL_DEVELOPMENT.md) for M1.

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
- Use `docker compose up --build -d` for local startup so service images reflect the checkout. The CI startup follows the same rebuild rule. [LOCAL_DEVELOPMENT.md](../docs/LOCAL_DEVELOPMENT.md#start-the-stack), [ci.yml:69](../.github/workflows/ci.yml#L69)
- Inside Compose, set `SMTP_HOST=mailpit`. The API container's loopback reaches the API container itself. Shell variables take precedence over `.env` for Compose interpolation. Clear a stale shell override before relying on the file. [docker-compose.yml:47](../docker-compose.yml#L47), [docker-compose.yml:82](../docker-compose.yml#L82), [.env.example:24](../.env.example#L24), [M1 audit:9](audits/2026-11-28-m1-audit.md#L9)
- Before `pnpm build`, unset an inherited `NODE_ENV`. In PowerShell use `Remove-Item Env:NODE_ENV -ErrorAction SilentlyContinue`. The root build calls the API and Next build scripts. [package.json:10](../package.json#L10), [apps/web/package.json:10](../apps/web/package.json#L10)
- Mailpit loses messages when its container is recreated because the service has no persistence volume. [docker-compose.yml:47](../docker-compose.yml#L47)
- Run WF-1 in CI through the `compose-smoke` job. This is the supported WF-1 verification path. [.github/workflows/ci.yml:56](../.github/workflows/ci.yml#L56), [.github/workflows/ci.yml:151](../.github/workflows/ci.yml#L151)
- After moving the repo, run `pnpm install` from the new root to refresh local workspace links. [pnpm-workspace.yaml](../pnpm-workspace.yaml), [package.json:4](../package.json#L4)

## Emails do not arrive in Mailpit

**Symptom.** The API logs `An authentication email could not be sent.` with `systemCode: ESOCKET`, and Mailpit shows nothing. Restarting Mailpit, or `down` and `up -d`, changes nothing.

**Cause found on 2026-12-29.** The root `.env` had `SMTP_HOST=127.0.0.1`, which is the value for running the app outside Docker. Compose gives `.env` values to the containers. Inside a container, `127.0.0.1` is the container itself, where nothing listens on port 1025, so the connection is refused. The network, DNS, Mailpit and the image were all healthy.

**Check** the value that each container really has:

```powershell
docker exec clinik-os-api-1 printenv SMTP_HOST
docker exec clinik-os-worker-1 printenv SMTP_HOST
```

**Fix.** Set `SMTP_HOST=mailpit` in `.env`, and keep `SMTP_HOST=127.0.0.1` in `.env.host`, which only host runs read. Then recreate the containers. A plain `restart` keeps the old value.

```powershell
docker compose -p clinik-os up -d --force-recreate mailpit api worker
```

Recreating Mailpit deletes the messages it holds. If the containers still show `127.0.0.1`, the terminal has its own `SMTP_HOST`: see [Before starting on the host](#before-starting-on-the-host).

`networkCode` in the log line names the reason: `ECONNREFUSED` means nothing listens at that address, and `ENOTFOUND` means the host name is unknown.

## Host-run worker

From the repository root, run `pnpm --filter @clinik/api worker:dev` in its own terminal. The [host-run setup](#host-run-api-and-web) supplies `WORKER_DATABASE_URL` for the `clinic_worker` role and `SMTP_HOST=127.0.0.1` for Mailpit. `MAIL_FROM` comes from the root `.env`. Run one reminder worker at a time and leave the Compose worker stopped when running the host worker.

## Swagger

Swagger exposure is disabled by default. Set `ENABLE_SWAGGER=true` or `1` in the API process environment to enable `/api/docs` and `/api/docs-json`. Use `false` or `0` to disable it. The values are case-insensitive, and any other value fails config validation. A shell export alone does not forward this flag to the Compose API service because the checked-in service environment does not pass it through. Generating the OpenAPI snapshot works with the routes disabled. [config.ts:10](../apps/api/src/core/config/config.ts#L10), [http-app.ts:51](../apps/api/src/http-app.ts#L51), [generate.ts:8](../apps/api/src/core/openapi/generate.ts#L8), [docker-compose.yml:68](../docker-compose.yml#L68)

## M2 migration checksum recovery · 2026-12-11

The owner reported successful role logins, Compose credentials matching `.env`, zero `FATAL` matches, and 0001–0007 recorded in `clinik_meta.schema_migrations`. The runner hashes the UTF-8 up file, a NUL byte, and the UTF-8 down file. It preserves line endings in both inputs. The pair digests below are from the working tree and local `master` (`5e1f7e6`). [Migrator](../apps/api/src/core/db/migrate.ts)

| Migration                      | Stored SHA-256                                                     | Current SHA-256                                                             | Last local `master` file change      |
| ------------------------------ | ------------------------------------------------------------------ | --------------------------------------------------------------------------- | ------------------------------------ |
| `0001_foundations`             | `4b27411556d484aa2d017492777dac85d637eccb00f22e9ec9b41ef4feef4f6d` | Match                                                                       | `30678b6`                            |
| `0002_m1a_identity_tenancy`    | `4fc85eee0b8b8de3c4ba0639c2092ff00346e7ae31436d2136953677e90f96cd` | Match                                                                       | `6835d2f`                            |
| `0003_v12_alignment`           | `155892f557b867d62a06ac4b914e0fefda9f24117eb994e41989b364bbf8bb37` | Match                                                                       | `5ac239e`                            |
| `0004_m2a_doctors_patients`    | `2091e96b79eb2036b9b7d2a88e41eecc3e93a62bb71466504f36640b24b8a35d` | Match                                                                       | `d6b52f0`                            |
| `0005_m2b_availability`        | `a14980a9db346cf7763d1d40e0d0c5c11405fffc0f4592a87e769bf10f666cba` | Match                                                                       | `67fc4e4`                            |
| `0006_canonical_time_zones`    | `5ab694f4460ea6c13b82e24eabc20638b470807aa0842d4f704c699d0e599a38` | Match                                                                       | `67fc4e4`                            |
| `0007_m2c_appointments`        | `8696bd849a563f10ad0a511f903996b42e04d9139c863952a307340219c18480` | Mismatch `c4e74d7f55ed7e11dfb527a63b51f900692d9333808d0f1a753471c4fd1622dc` | `862a2b1`, which introduced the pair |
| `0008_m2d_notification_worker` | Pending                                                            | `6d340b6503b21b385414d2e9142bce7546ea4195d1ac816bd33df303b4cf54c5`          | `ea05a9b`                            |

Using the end of each date in Asia/Kolkata and the first-parent history of local `master`, the checks found these exact pair digests in the snapshots below. Later migration pairs were absent at the corresponding cutoff.

- 2026-11-21 (`5ac239e`), 0001–0003.
- 2026-11-29 (`ab22cf4`), 0001–0004.
- 2026-11-30 (`43111bd`), 0001–0004.
- 2026-12-04 (`a766611`), 0001–0006.

Both 0007 files at `862a2b1` have the same bytes as the current LF pair. Converting both to CRLF reproduces the exact stored digest. The Git history shows no later edit to either file. The runner connects, checks the non-superuser `clinic_migrator` role, acquires its advisory lock, reads and sorts migration pairs, and loads history before comparing the digest for 0007. That comparison throws before the 0008 migration body runs. The current up path ignores history names absent from the local file list and has no separate gap check. The down path checks the latest history row against its local pair.

### Owner recovery · DATA KEPT

Before restarting migration services, run this once. It verifies the checkout's pair digest and updates only the known 0007 checksum. The transaction aborts if 0008 is already recorded or the expected old checksum is absent.

```powershell
Set-Location C:\dev\c-project
$checksum = @'
const { readFileSync } = require('node:fs');
const { createHash } = require('node:crypto');
const base = 'apps/api/migrations/0007_m2c_appointments';
console.log(createHash('sha256').update(readFileSync(base + '.up.sql', 'utf8'))
  .update('\0').update(readFileSync(base + '.down.sql', 'utf8')).digest('hex'));
'@ | node
if ($LASTEXITCODE -ne 0 -or $checksum -cne 'c4e74d7f55ed7e11dfb527a63b51f900692d9333808d0f1a753471c4fd1622dc') {
    throw 'Unexpected migration 0007 file checksum'
}
@'
BEGIN;
SELECT pg_advisory_xact_lock(1947120026);
DO $repair$
BEGIN
  IF EXISTS (
    SELECT 1 FROM clinik_meta.schema_migrations
    WHERE name = '0008_m2d_notification_worker'
  ) THEN
    RAISE EXCEPTION 'Expected 0008 to be pending';
  END IF;
  UPDATE clinik_meta.schema_migrations
  SET checksum = 'c4e74d7f55ed7e11dfb527a63b51f900692d9333808d0f1a753471c4fd1622dc'
  WHERE name = '0007_m2c_appointments'
    AND checksum = '8696bd849a563f10ad0a511f903996b42e04d9139c863952a307340219c18480';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Expected the 0007 CRLF checksum';
  END IF;
END;
$repair$;
COMMIT;
'@ | docker compose -p clinik-os exec -T postgres psql -X -U postgres -d clinik_os -v ON_ERROR_STOP=1
if ($LASTEXITCODE -ne 0) { throw 'Checksum repair failed' }
```

### Owner rebuild · DATA KEPT (PostgreSQL)

```powershell
docker compose -p clinik-os up -d --build
if ($LASTEXITCODE -ne 0) { throw 'Compose startup failed' }
docker compose -p clinik-os ps -a
docker compose -p clinik-os exec -T postgres psql -X -U postgres -d clinik_os -c 'SELECT name FROM clinik_meta.schema_migrations ORDER BY name'
```

This recovery retains the PostgreSQL volume and changes only migration metadata before 0008 runs. Existing Mailpit messages depend on the lifetime of the Mailpit container.

### Proposed CI guard

Compare against the trusted PR base SHA with `git diff --exit-code --no-renames --diff-filter=MDT "$BASE_SHA" HEAD -- apps/api/migrations`. Use the base revision from the PR event and retain the checkout of that revision. This rejects modifications, deletions, and type changes to merged files, including the deleted side of a rename. New migration pairs can still be added. Keep the migration up/down/up test in CI to verify new pairs.

## M3b · Synthetic data and MinIO

Build the API, point `DATABASE_URL` at a disposable PostgreSQL database migrated through 0010 using its `clinic_app` role, and create an active organization in that database. Run the seed from the repository root with that organization's slug.

```powershell
pnpm --filter @clinik/shared build
pnpm --filter @clinik/api build
pnpm seed:synthea --org synthetic-clinic database/seed/synthea
```

Run the seed a second time to check that all inserted counts are zero. The fixture files use `<Patient.id>.json`. Failed bundles are identified by their one-based position in that sorted directory, and the CLI prints counts only. Apply migrations and run the seed from uncommitted code against disposable databases only. Never run either against `clinik-os` from an uncommitted checkout.

The API uses `STORAGE_INTERNAL_ORIGIN`, `STORAGE_BUCKET`, `STORAGE_ACCESS_KEY` and `STORAGE_SECRET_KEY`. Compose uses `http://minio:9000` for the API and web, maps the API credentials from `MINIO_ROOT_USER` and `MINIO_ROOT_PASSWORD`, and defaults the bucket to `clinik-files`. The web also needs the same `STORAGE_INTERNAL_ORIGIN` and `STORAGE_BUCKET`. Browsers use `/storage/` on the web origin. Keep the API signing origin and web proxy origin identical, including the port.

### Host-run API and web

With PostgreSQL, Mailpit and MinIO running on their published local ports, copy the host template once from the repository root. PostgreSQL must already have the schema for this checkout. The template matches the development credentials in `.env.example`. If you changed credentials, database name, bucket or ports, set the matching values in `.env.host`, and URL-encode any special characters in the database passwords.

```powershell
Copy-Item .env.host.example .env.host
pnpm --filter @clinik/shared build
```

Run each command in its own terminal from the repository root, with the Compose API, worker and web stopped. Each script loads `.env` first, then applies the optional `.env.host` overrides. Compose continues to use `.env` independently. [Host template](../.env.host.example)

```powershell
pnpm --filter @clinik/api start:dev
pnpm --filter @clinik/api worker:dev
pnpm --filter @clinik/web dev
```

Open the app at `http://127.0.0.1:3000` so the browser can use Web Crypto to hash reports. Check MinIO readiness at `http://127.0.0.1:9000/minio/health/ready` and check the configured bucket in the MinIO console at `http://127.0.0.1:9001`. On startup the API verifies that bucket, creates it privately if absent, and confirms it is reachable before listening. A startup failure reports the storage step and available HTTP, S3 or system error codes. For example, `storage.config` with `STORAGE_NOT_CONFIGURED` means the API process did not inherit the storage settings, and `storage.headBucket` with `ECONNREFUSED` means it could not reach MinIO.

For the owner-approved disposable run, verify `clinik-os` is stopped, use the `clinik-smoke` project, and follow the CI workflow from WF-1 through WF-4. For a local WF-4 run set `COMPOSE_PROJECT_NAME=clinik-smoke` and `WF4_LOCAL_SMOKE=1` in the Playwright terminal. Finish with `docker compose -p clinik-smoke down -v --rmi local`. [CI workflow](../.github/workflows/ci.yml)

Run `pnpm phi:log-scan <captured-log>` against UTF-8 test or service logs. The CI smoke gate scans captured API, worker, web and PostgreSQL logs for synthetic clinical sentinels and signed storage query parameters. The script reports counts and fails on matches, empty files or unreadable logs. [Scanner](../scripts/phi-log-scan.mjs)

### Before starting on the host

**Stop the Docker app services.** The host web and the Compose web both use port 3000, and only one reminder worker should run. Leave PostgreSQL, Mailpit and MinIO running.

```powershell
docker compose stop api worker web
```

**Clear variables set in the terminal.** A variable that already exists in the terminal overrides `.env` and `.env.host`: `node --env-file` never replaces it. This applies to empty values too. Compose also prefers terminal variables over `.env`. If a setting in the files seems to be ignored, list the variables this terminal holds. The command prints names only.

```powershell
Get-ChildItem Env: | Where-Object Name -match '^(NODE_ENV|LOG_LEVEL|API_|APP_|DATABASE_|WORKER_|MIGRATOR_|SMTP_|MAIL_|STORAGE_|DAILY_|STRIPE_|TRUSTED_)' | Select-Object -ExpandProperty Name
```

Remove one with `Remove-Item Env:STRIPE_SECRET_KEY` (in Git Bash, `unset STRIPE_SECRET_KEY`), or open a new terminal. If it comes back in a new terminal, it is stored in the Windows user or system environment variables or in a shell profile. Restart VS Code after removing it there.

**Use one host name.** Keep `STRIPE_SUCCESS_URL` and `STRIPE_CANCEL_URL` on the same host as `APP_BASE_URL`, and open the app at that host. Browsers treat `localhost` and `127.0.0.1` as different sites, so the session cookie for one is not sent to the other, and a patient returning from Checkout appears signed out. Leaving both variables empty uses `APP_BASE_URL`.

**Read startup failures.** A failed start logs `step`, `errorClass`, `code`, `systemCode` and `configFields`. `configFields` names the variables to fix. `reason: database-connection-closed` means the port accepted the connection and then closed it. If PostgreSQL is healthy, restart its container to restore Docker's port forwarding.

### Daily and patient invitations

The host template sets `DAILY_MODE=fake`. The API ignores Daily credentials in this mode, and the web blocks Daily frames. Joining displays “Video unavailable (test mode)” and leaves chat and the clinical side panel available.

For a real call on a disposable host setup, set `DAILY_MODE=real` and `DAILY_DOMAIN` to the Daily hostname, such as `clinic-sandbox.daily.co`. Supply `DAILY_API_KEY` in the API terminal environment. Restart the host API and web processes after changing these settings. Supply the mode and domain at web build time for a production build.

Create a synthetic, verified patient with an email address, book a video visit, and send **Invite to portal** from their profile. Open the invitation from local Mailpit at `http://127.0.0.1:8025` in a separate browser profile. Accept it and sign in to **My video visits**. Use **Today** or the appointment's **Consultation room** link in the doctor's browser. [Host template](../.env.host.example)

## M6 · Self-registration with Mailpit

1. Use a local synthetic clinic with an active branch, doctor and future slots. Open `/portal/<clinic-slug>/register` on the configured web origin. Use fictional details and a fresh address under `example.test`.
2. Confirm that the page explains first-visit confirmation. Submit once. For a lost email, choose **Request a new link** and repeat registration using the same address and desired password. Only the latest link and password work. Verified accounts receive sign-in/reset instructions. Sign-in is blocked until verification.
3. Open [local Mailpit](http://127.0.0.1:8025), find the verification message and open its single-use link on the same web origin. Never paste tokens into logs or tickets. Sign in and open `/portal`.
4. Check the pending profile in the receptionist verification queue. Verify the patient before starting an encounter. To test multiple profiles, stay signed in and register at another clinic with the prefilled email and no password field, then reopen the portal and choose a clinic.
5. Use fake providers and synthetic records for [the workflow checks](M6_VERIFICATION.md). The existing identity session expires after 30 idle minutes.

## Stripe test mode

Docker Compose needs no Daily or Stripe keys. With `DAILY_API_KEY` and `STRIPE_SECRET_KEY` empty or absent, development uses the fakes. An incomplete real setup stops the API and names the missing field.

The host template sets `STRIPE_MODE=fake`. Fake Checkout skips Stripe and returns the patient straight to the payment status page, which keeps waiting until a signed webhook arrives. The fake is refused when `NODE_ENV=production`.

To use the real Stripe test API:

1. Set the keys in the file that your setup reads: `.env` for Docker, `.env.host` for the host setup. Docker reads `.env`, not `.env.host`. Set `STRIPE_MODE=real`, `STRIPE_SECRET_KEY=sk_test_…` and optionally `STRIPE_PUBLISHABLE_KEY=pk_test_…`. The API refuses any other key prefix and names only the field.
2. Forward webhooks with the Stripe CLI:

   ```sh
   stripe listen --events checkout.session.completed --forward-to http://127.0.0.1:3000/api/v1/webhooks/stripe
   ```

   Port 3000 is for Docker, where the API has no port of its own on the PC. For the host setup use port 3001, or the `API_PORT` you set.

3. Copy the `whsec_…` value that `stripe listen` prints into `STRIPE_WEBHOOK_SECRET` in the same file. Then restart the host API, or run `docker compose up -d api` for Docker. A plain `restart` keeps the old value.
4. Sign in as a linked patient, open **My invoices**, select **Pay** and use test card `4242 4242 4242 4242` with any future expiry and any CVC.

Return URLs default to `APP_BASE_URL`. `STRIPE_SUCCESS_URL` and `STRIPE_CANCEL_URL` may override them, and `{INVOICE_ID}` is replaced with the invoice ID. Never commit `.env` or `.env.host`, and never paste the keys or the webhook secret into logs or issues.

The `clinik-smoke` stack runs WF-5 with `STRIPE_MODE=fake` and a synthetic `STRIPE_WEBHOOK_SECRET`. The test signs events locally.

## Demo setup

Use a migrated disposable development database through a local `clinic_app` connection. Build from the repository root with `pnpm build`. Set `DATABASE_URL` in this shell, disable real provider credentials and use `DAILY_MODE=fake` and `STRIPE_MODE=fake`. Keep secrets out of commands, output and source files. In PowerShell, enter a new password at the masked prompt.

```powershell
$credential = Read-Host 'Demo password' -AsSecureString
try {
  $env:DEMO_PASSWORD = [System.Net.NetworkCredential]::new('', $credential).Password
  pnpm demo:setup
} finally {
  Remove-Item Env:DEMO_PASSWORD -ErrorAction SilentlyContinue
  $credential.Dispose()
}
```

Use the normal password policy (12–128 characters). A weaker value is refused. Append `@example.test` to the printed login stems. The password applies only to newly created accounts. Repeat on the same clinic day to see zero appointments added. A later day fills only missing occurrences for that day. Never use this command to rotate a password. See [D69](adr/D69-demo-seed.md) and the [walkthrough](DEMO_SCRIPT.md).

### Portal links

Open [/portal/demo-lotus](http://127.0.0.1:3000/portal/demo-lotus) or [/portal/demo-cedar](http://127.0.0.1:3000/portal/demo-cedar) on the local web origin. Each page offers **Register** and **Sign in** for a known clinic. There is no clinic directory. Owners and admins can use **Patient registration link** in clinic settings to copy the URL or display the SVG QR code. A phone scanning a localhost URL would reach itself. For a single-machine demo, open the copied link in a separate browser profile.

## Inactive chart counts

For D67, run this single read-only statement in an authorized tenant transaction with `app.current_org_id` already set. Run separately for each clinic. No context means no tenant data. The counts are independent of each other and expose no identifiers. Resolve legacy work at the desk. Do not move records or auto-repair balances.

```sql
WITH inactive AS (
  SELECT organization_id, id
  FROM patients
  WHERE organization_id = nullif(current_setting('app.current_org_id', true), '')::uuid
    AND status = 'inactive'
)
SELECT
  count(*) FILTER (WHERE a.status IN ('checked_in', 'in_progress')) AS active_visits,
  count(*) FILTER (WHERE a.status IN ('scheduled', 'confirmed')
                    AND a.starts_at > now()) AS future_visits,
  (SELECT count(*)
   FROM invoices i JOIN inactive p
     ON (i.organization_id, i.patient_id) = (p.organization_id, p.id)
   WHERE i.status IN ('issued', 'partially_paid')) AS open_invoices
FROM appointments a JOIN inactive p
  ON (a.organization_id, a.patient_id) = (p.organization_id, p.id)
```
