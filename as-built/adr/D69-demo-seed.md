# D69 · CLI-only synthetic demo fixtures

Accepted by the owner for M7 on 2026-12-22.

Run [demo:setup](../LOCAL_DEV_NOTES.md#demo-setup) only on a disposable, migrated development database as `clinic_app`. Reject production, non-demo or renamed targets and incomplete pairs. A conflicting login during provisioning aborts the transaction. A rerun leaves existing passwords and grants alone. Check `DEMO_PASSWORD` against the normal identity policy for each login before writing. Explicit email addresses use only `@example.test`. The printed table contains login stems and roles, never the password.

A transaction lock serializes setup. The first run creates two clinics with two branches each, shared logins, local role scopes, availability, codes and billing examples. Tenant writes use `runInTenant`. Import the checked-in bundles using the Synthea mapper and tenant importer. Each clinic's separate portal chart is desk-verified and linked to the email-verified patient login.

The CLI inserts fixed historical appointments directly as tenant fixtures, including yesterday's completed encounter, signed SOAP, released summary and lab. It also inserts today's two slots and a pair three days ahead. No public booking switch exists. Scheduling keeps `APPOINTMENT_IN_PAST`.

Stable identifiers include clinic, local calendar date and mode. A repeat skips existing occurrences, including cancelled or moved bookings. On later days, fill only missing slots for that local day and their associated video sessions. Existing history, bills and imports stay untouched. The [fixed-clock test](../../apps/api/test/http/m7-demo.e2e.spec.ts) crosses clinic midnight and signs in and books as the patient.
