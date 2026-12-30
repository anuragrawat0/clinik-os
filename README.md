# Clinik OS

Clinik OS is a web app that runs the daily work of several clinics in one place: booking, medical records, video visits, billing and a patient portal. Small clinics often use a separate tool for each of these, which leads to double bookings, lost records and late bills.

> **Synthetic data only. Not for real patients. No compliance claim.**

## Screenshots

All names and records below are made up.

**Dashboard**

![Owner dashboard with today's visit counts, the week's visits, unpaid invoices and a month calendar](.github/images/dashboard.png)

**Doctor's visit page**

![Doctor's visit page with a draft SOAP note next to the diagnosis, prescription and lab order cards](.github/images/doctor-visit.png)

**Calendar**

![Week calendar for one branch, with a column for each doctor and a status on every appointment](.github/images/calendar.png)

**Patient portal**

![Patient portal overview with two upcoming visits and an unpaid bill](.github/images/patient-portal.png)

## Main features

**Owner and admin**

- Set up the clinic, its branches and its price list.
- Invite staff by email and give each person a role.
- See who opened a patient's chart. Owners and admins cannot read the chart itself unless they also have the doctor role.

**Reception**

- Register patients, with a warning when a similar patient already exists.
- Book, move and cancel visits, including weekly or two-weekly repeats.
- Create invoices, record payments and track insurance claims.

**Doctor**

- Set working hours and see the day's visits.
- Write and sign visit notes. A signed note is never overwritten: a change creates a new version with a reason.
- Add diagnoses, prescriptions and lab orders, and choose which results the patient can see.
- Hold video visits with chat and the patient's chart beside the call.

**Patient**

- Register from the clinic's link, then book visits. Patients can cancel if the visit is more than 24 hours away.
- Join video visits.
- Read released visit summaries, prescriptions and lab results.
- See bills and pay them online.

There are also two smaller roles: a branch manager, and a platform administrator who creates clinics but cannot see patient data.

## Tech stack

| Part            | Tools                                                                  |
| --------------- | ---------------------------------------------------------------------- |
| Web             | Next.js, React, TypeScript, Tailwind CSS                               |
| API             | NestJS, TypeScript, Drizzle ORM, Zod                                   |
| Database        | PostgreSQL 16                                                          |
| Background jobs | pg-boss, which keeps its queue in PostgreSQL                           |
| Files           | MinIO (S3-compatible storage)                                          |
| Payments, video | Stripe in test mode, Daily                                             |
| Tests           | Vitest, Playwright, Testcontainers, axe for accessibility              |
| Running it      | Docker Compose, with GitHub Actions for tests and full-workflow checks |

```mermaid
flowchart LR
  Browser --> Web["Web (Next.js)"]
  Web -->|/api| API["API (NestJS)"]
  Web -->|/storage| MinIO[("MinIO files")]
  API --> DB[("PostgreSQL")]
  API --> MinIO
  API -->|create checkout| Stripe
  Stripe -->|signed message| Web
  API -->|create room| Daily
  Browser -.->|pay| Stripe
  Browser -.->|video call| Daily
  Worker["Worker (reminders)"] --> DB
```

The API and the worker are one codebase that runs as two processes. The browser never calls the API directly. The web app passes those requests on.

## How it handles the hard parts

**Keeping clinics separate.** Every table that belongs to a clinic has a PostgreSQL row-level security rule, so the database itself hides other clinics' rows. Each request sets its clinic inside one transaction, and the app's database user cannot turn the rule off. [Security rule](apps/api/migrations/0001_foundations.up.sql#L58) · [Transaction code](apps/api/src/core/db/transaction-context.ts)

**Preventing double booking.** A PostgreSQL constraint refuses two active visits that overlap for the same doctor or the same patient. If two people book the same slot at once, one succeeds and the other sees a clear message. [Constraint](apps/api/migrations/0007_m2c_appointments.up.sql#L52) · [Decision D40](as-built/adr/D40-appointment-booking.md)

**Logging every chart read.** When staff open a chart, the API writes a log entry before it sends the data. If the entry cannot be saved, the chart is not shown. [Code](apps/api/src/core/access/clinical-read.interceptor.ts) · [Decision D46](as-built/adr/D46-clinical-read-audit.md)

**Confirming online payments.** An online payment counts only when Stripe's signed message arrives and its amount matches. Returning to the "paid" page changes nothing by itself. [Code](apps/api/src/modules/billing/webhook.service.ts) · [Decision D60](as-built/adr/D60-portal-checkout-and-webhooks.md)

## Quick start

You need [Git](https://git-scm.com/downloads) and [Docker Desktop](https://www.docker.com/products/docker-desktop/). Ports 1025, 3000, 5432, 8025, 9000 and 9001 must be free. You do not need Node.js, a Stripe account or a Daily account.

### 1. Start the app

Windows (PowerShell):

```powershell
git clone https://github.com/anuragrawat0/clinik-os.git
cd clinik-os
Copy-Item .env.example .env
docker compose up --build -d
```

Mac or Linux:

```sh
git clone https://github.com/anuragrawat0/clinik-os.git
cd clinik-os
cp .env.example .env
docker compose up --build -d
```

Docker reads its settings from `.env`. The example values work as they are, for local use only. The first build takes several minutes.

### 2. Load the demo data

This creates two demo clinics with staff, patients, visits and bills. Choose your own password of 12 to 128 characters. It becomes the password for every demo login.

Windows (PowerShell):

```powershell
$env:DEMO_PASSWORD = 'your-own-demo-password'
docker compose run --rm -e DEMO_PASSWORD -v "${PWD}/database/seed:/app/database/seed:ro" api node dist/cli/demo-setup.js
Remove-Item Env:DEMO_PASSWORD
```

Mac or Linux:

```sh
export DEMO_PASSWORD='your-own-demo-password'
docker compose run --rm -e DEMO_PASSWORD -v "$PWD/database/seed:/app/database/seed:ro" api node dist/cli/demo-setup.js
unset DEMO_PASSWORD
```

### 3. Sign in

Open <http://127.0.0.1:3000> and sign in with one of these emails. Then choose **Lotus Demo Clinic**. Use `127.0.0.1`, not `localhost`.

| Email                       | Role         |
| --------------------------- | ------------ |
| `demo-owner@example.test`   | Clinic owner |
| `demo-desk@example.test`    | Reception    |
| `demo-doctor@example.test`  | Doctor       |
| `demo-patient@example.test` | Patient      |

Emails sent by the app appear in Mailpit at <http://127.0.0.1:8025>.

### Start empty instead

To skip the demo data, create the first platform administrator. The command asks for a password twice. Use 12 to 128 characters and leave out the word before the `@` in your email, which here is `admin`. Then sign in, create a clinic with an owner email, and open the invitation in Mailpit.

```sh
docker compose run --rm api node dist/cli/create-admin.js --email admin@example.test --name "Clinic Admin"
```

### Stop

`docker compose down` stops the app and keeps the data. `docker compose down -v` also deletes the data.

## Run the tests

You need Node.js 22.12 or a later 22 release, and Docker must be running. The database tests start their own temporary PostgreSQL.

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm --filter @clinik/shared build
pnpm exec playwright install chromium
pnpm test
```

### Run without Docker for the API, worker and web

You need Node.js 22.12 or a later 22 release. Do step 1 first. PostgreSQL, MinIO and Mailpit stay in Docker.

```sh
docker compose stop api worker web
corepack enable
pnpm install --frozen-lockfile
pnpm --filter @clinik/shared build
```

Copy `.env.host.example` to `.env.host`. Then run each command in its own terminal:

```sh
pnpm --filter @clinik/api start:dev
pnpm --filter @clinik/api worker:dev
pnpm --filter @clinik/web dev
```

There are 1,242 API tests and 446 web tests. On 30 December 2026 all of them passed, but four API tests first failed on a busy computer and passed when run again on their own. A full run took about 20 minutes.

GitHub Actions also starts the whole app in Docker and runs six workflows from start to finish, from setting up a clinic to a patient paying a bill.

## Known limits

- Not deployed. It runs on your own computer with Docker.
- Email goes to Mailpit, a local test inbox. Nothing reaches a real mailbox.
- No refunds. The app marks a payment that needs one, and staff must handle it by hand.
- No multi-factor sign-in (MFA).
- No SMS.
- Video chat asks the server for new messages every three seconds. It does not use a live connection.
- Without keys, the app uses built-in stand-ins for Stripe and Daily. The video page then shows "Video unavailable (test mode)", and an online payment stays unconfirmed. The automated tests use the same stand-ins. A full video call through the real Daily service is not confirmed.
