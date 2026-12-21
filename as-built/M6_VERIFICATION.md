# M6 · Local verification

Branch `m6-portal` from `7aa5c9fece58e282ca0cc34ad80797a330ac66a2`. The [implementation notes](AS_BUILT.md#m6--patient-portal) and [status](STATUS.md) cover scope and the approved session timeout discrepancy.

## Phone normalization · 2026-12-21

### Two full runs after the legacy comparison fix

Both consecutive `pnpm test` commands exited 0 with `VITEST_MAX_WORKERS=5`. Both include the Chromium tests. These runs supersede the earlier phone run with 1,017 API tests, which preceded the legacy-row regression test.

| Run (IST)             | API                               | Web                           | PHI scan               |
| --------------------- | --------------------------------- | ----------------------------- | ---------------------- |
| 1 · 06:50:19–07:04:45 | 1,018/1,018 in 89 files, 737.56 s | 214/214 in 24 files, 122.77 s | 8,612 lines, 0 matches |
| 2 · 07:04:48–07:20:25 | 1,018/1,018 in 89 files, 811.07 s | 214/214 in 24 files, 118.26 s | 8,612 lines, 0 matches |

The SHA-256 fingerprint of 488 files was `0b339659dfc43799460edb90fecc2b2600e7ad3f304d805c9281753399cb4562` before run 1, between runs and after run 2. The check covered Git-listed tracked and non-ignored untracked files under `apps/`, `packages/`, `scripts/`, `database/` and the root package manifest, pnpm lockfile, workspace file and base TypeScript config. It hashed each sorted path, a NUL separator and the binary SHA-256 digest of the file bytes. Verification notes were outside this set.

### Duplicate detection

The earlier warning test covered two different input formats after the first record had already been saved in E.164. It did not cover a legacy row. The former query compared the raw column to the input, which missed that case.

[PatientService.duplicateRows](../apps/api/src/modules/patients/patient.service.ts#L151) now parses the source phone with the [shared input schema](../packages/shared/src/patient.ts#L15), even when the source comes from a stored patient. [PostgreSQL normalizes the candidate phone](../apps/api/src/modules/patients/patient.service.ts#L44) during comparison. The same organization and date of birth are still required. Empty or invalid source numbers cannot produce a phone match. No data migration or write-back runs.

The [legacy regression test](../apps/api/test/http/m6-portal.e2e.spec.ts#L144) writes spaced and grouped synthetic values directly into the disposable test database. Staff registration returns HTTP 409 with only `phone` as the reason. Each patient appears on the other's possible-duplicates list. The test re-reads both original phone strings and verifies they have not changed.

### Spot-revert evidence

Each check saved the original file bytes in memory, changed only the expression under test, and ran Vitest from the workspace root. A `finally` block restored the bytes and checked both SHA-256 and byte equality with `SequenceEqual`. Both comparisons returned true. No test was changed for either negative run.

**Shared input normalization** — [packages/shared/src/patient.ts:9](../packages/shared/src/patient.ts#L9). Temporarily replaced the body of `normalizePhone` with `return value;`. Ran `pnpm --filter @clinik/shared build` after the change and again after restoration. The negative command `pnpm --filter @clinik/api exec vitest run test/unit/phone-input.spec.ts` exited 1.

```text
SHA-256 before    CF4E93C262A31E766E48D8CD2ECD6B7EF60857F648CFF08C810FB5400B8527B8
SHA-256 reverted  3E5936E09A24079FB4FF599FCA13525E41458BA56BA0AF46237A3D9B75FB9B83
SHA-256 restored  CF4E93C262A31E766E48D8CD2ECD6B7EF60857F648CFF08C810FB5400B8527B8
byte equal True

FAIL  test/unit/phone-input.spec.ts > international phone input > normalizes +91 9800000000 to the same stored value
    "message": "Invalid string: must match pattern /^\\+[1-9]\\d{6,14}$/"
 ❯ test/unit/phone-input.spec.ts:16:31
Tests  8 failed | 10 passed (18)
```

**Stored candidate normalization** — [apps/api/src/modules/patients/patient.service.ts:166](../apps/api/src/modules/patients/patient.service.ts#L166). Temporarily replaced `storedPhone` with the raw `patients.phone` in the equality check while keeping source normalization. The negative command `pnpm --filter @clinik/api exec vitest run test/http/m6-portal.e2e.spec.ts -t "matches legacy phone formatting"` exited 1.

```text
SHA-256 before    D4F1B5D46890ABE73B800D7D7211737DF72B534B6483C18ED13EA4AE32708EC5
SHA-256 reverted  0406161724AD5EA54C80F51B2BD0A2BB714753F4270258DAC026391AA05CE8BA
SHA-256 restored  D4F1B5D46890ABE73B800D7D7211737DF72B534B6483C18ED13EA4AE32708EC5
byte equal True

FAIL  test/http/m6-portal.e2e.spec.ts > M6 portal > matches legacy phone formatting on both sides without rewriting patient records
Error: expected 409 "Conflict", got 201 "Created"
Tests  1 failed | 23 skipped (24)
```

## M6 review fixes · 2026-12-21

Scope follows [Opus's review](audits/2026-12-21-m6-review.md) and the [D63](adr/D63-patient-registration.md) and [D64](adr/D64-duplicate-handling.md) amendments. All data in the checks was synthetic. No new dependency, migration, protected identity core change or remote Git action. The 30-minute idle timeout remains unchanged.

### Final checks

Two complete `pnpm test` runs on 2026-12-21 used `VITEST_MAX_WORKERS=5`. Both exited 0.

| Run (IST)         | API                           | Web                          | PHI scanner            |
| ----------------- | ----------------------------- | ---------------------------- | ---------------------- |
| 01:59:36–02:07:55 | 989/989 in 88 files, 430.30 s | 206/206 in 24 files, 65.49 s | 8,246 lines, 0 matches |
| 02:08:00–02:16:07 | 989/989 in 88 files, 423.55 s | 206/206 in 24 files, 60.81 s | 8,246 lines, 0 matches |

The 55 non-documentation working-tree paths had matching SHA-256 values before and after each run. Both local manifests had digest `3775C1545B89B306E22FFFAA9F7F18A0B6F588D4919769F60414ADAF778275AE`. Only documentation was edited after run two.

- `pnpm lint`, `pnpm typecheck`, `pnpm boundary:check`, `pnpm build` and `git diff --check` passed. `pnpm audit --prod` found no known vulnerabilities.
- Ran `pnpm exec prettier --write` on touched files with project exclusions for generated artifacts. The only `pnpm format:check` warning was the pre-existing ignored file `.github/modernize/.runtime/agent-hooks/guardModernizeDelegation.mjs`. The check excluding only that file passed.
- The pre-build snapshots, build outputs and explicit `pnpm api:openapi` and `pnpm api:client` outputs matched byte for byte.

```text
89AD79BA1D710F91D221FD91ACBD604719C5C76CEDE0A5B7A17DA5FB2304C8D9  apps/api/openapi/openapi.json
6BE5B5A06613E922F568C6504C4A58A482B5ACCA12F3C43E5B4DB379BFE337E9  apps/web/src/lib/api-client/schema.d.ts
```

### Timing and ownership

The registration service hashes before the database work, queues delivery on the same post-commit path and holds every accepted response for a minimum of 250 ms. The test clock advances 16 minutes per round, the group order rotates and three warm-up rounds are discarded. The comparison uses the middle value at sorted index 30 in 60 raw HTTP measurements per group.

| Run           |       New | Duplicate |   Pending | Active account | Largest spread |
| ------------- | --------: | --------: | --------: | -------------: | -------------: |
| Opus R6-R2    | 264.89 ms | 264.69 ms | 264.72 ms |              — |        0.20 ms |
| Builder       | 264.44 ms | 264.81 ms | 264.80 ms |      264.93 ms |        0.49 ms |
| Delay removed |  49.25 ms |  49.54 ms |  47.73 ms |       34.68 ms |       14.86 ms |

The review's original timing probe reports the distributions. The builder test enforces the 3 ms bound. An initial focused run caught a missed cross-clinic deletion. The corrected code first discovers the login's links under the user-only RLS policy, then deletes in each organization with transaction-local context. The initial R6-12 assertion used the pre-acceptance session and received 401. The assertion now follows the successful rotation. All nine affected focused tests passed after those corrections.

### Owner browser checks

1. Use [local Mailpit](LOCAL_DEV_NOTES.md#m6--self-registration-with-mailpit) to repeat registration with a new password. Verify only the latest email link works. Try the previous password, then sign in with the replacement.
2. Invite an unverified address as a doctor and another as a patient. Check the earlier verification links no longer work. Use a verified account to add a second clinic with no password field.
3. Check the pending booking limit, cancellation, slot refresh and desk verification. Confirm a released result appears while the visit is still open and no SOAP text appears.
4. In Record access, compare a patient chat read and portal read with a staff read. Check the self label, resource names and staff name. Verify that staff can resolve an inactive duplicate by invitation without moving either chart's appointments.

The booking cap applies only to patient-initiated portal bookings. Every upcoming appointment for the same patient and clinic counts, including staff bookings. The mixed-channel race and the unmodified M2c R4 and R8 regressions all passed. Cancellation and limit spot reverts were repeated against the final scheduling source.

### Changes to Opus's defect probes

Only the defect expectations and descriptions changed, with the three owner-approved fixture clarifications below. Line numbers refer to the updated files. The database probes, audit report and all other review cases remain unchanged.

| File and line                                                 | Old                                                                                                   | New                                                                                                                                                                                                                                           |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/api/test/http/m6-review.e2e.spec.ts:641–653` R6-08      | Released lab hidden while visit open                                                                  | Visible before and after close.                                                                                                                                                                                                               |
| `apps/api/test/http/m6-review.e2e.spec.ts:803` R6-11          | Retry-After absent                                                                                    | Positive integer on 429.                                                                                                                                                                                                                      |
| `apps/api/test/http/m6-review.e2e.spec.ts:842–885` R6-01      | One verification email plus reminder. First chart invite 409, second acceptance 401. Account pending. | Two verification emails. Both invitations issued before either is accepted. Race both, require one 204 and one 401, one verified active owner and only the winner's chart. Both original targets retained.                                    |
| `apps/api/test/http/m6-review.e2e.spec.ts:887–912` R6-02      | Doctor and admin against one unverified address each return 401.                                      | Doctor claims the first login with 204. A fresh pending address gives the admin an independent 204. A later attempt on the first, now verified, address returns 401. Registration cannot overwrite its invitation password. Control retained. |
| `apps/api/test/http/m6-review.e2e.spec.ts:914–929` R6-03      | First link and password work, second password fails                                                   | Old token 400, new token 204, old password 401, replacement works. Chart retained.                                                                                                                                                            |
| `apps/api/test/http/m6-review.e2e.spec.ts:931–958` R6-12      | Acceptance and profile lookup 404, original link retained                                             | Acceptance 204, surviving link only, profile 200 with the session cookie rotated by successful acceptance.                                                                                                                                    |
| `apps/api/test/http/m6-review.e2e.spec.ts:1116–1129` R6-07    | All slots accepted                                                                                    | First three accepted, remaining requests return 422 PENDING_BOOKING_LIMIT, three rows.                                                                                                                                                        |
| `apps/api/test/http/m6-review.e2e.spec.ts:1286–1313` R6-04    | All three filters empty and actor label null                                                          | All and allowed show the read, denied stays empty. Unfiltered label is Patient (self) with no name or roles.                                                                                                                                  |
| `apps/web/test/unit/m6-review.spec.tsx:186` R6-W1             | Patient double-booking message starts with staff wording                                              | Reject that wording.                                                                                                                                                                                                                          |
| `apps/web/test/unit/m6-review.spec.tsx:375` R6-W3             | No replacement link control                                                                           | One control.                                                                                                                                                                                                                                  |
| `apps/web/test/unit/m6-review.spec.tsx:420–425` R6-W4         | Lost time visible, same request count                                                                 | Lost time hidden, additional slot request. Original retry and key assertions retained.                                                                                                                                                        |
| `apps/web/test/unit/m6-review.spec.tsx:498,543,557–558` R6-04 | Chat fixture label null, panel shows Clinic member and lacks a patient label                          | Only the mocked label value changed to Patient (self). Assert the list item shows Patient (self) and never Clinic member.                                                                                                                     |

### Builder coverage and original change categories

- **(a) Exact additions.** Original catalogue oracle, RBAC snapshot, public routes, M2 route inventory and M5 invoice fixture.
- **(b) Migration pins.** None.
- **(c) Same-intent selection.** Original M4 video query. See the initial build table for individual paths and lines.
- The builder's `apps/api/test/http/m6-portal.e2e.spec.ts` now covers invitation takeover in three roles and two clinics, verified and disabled login protection, cross-session selectors, linked platform admin refusal, expired-link recovery, concurrent capacity and cancellation, pending data and download gates, prescription notes, clinical access labels and appointment retention. It replaces the one-pair 350 ms comparison with the repeated median test. The same signed-in second-clinic test omits the password per the revised contract. Both rate-limit tests assert Retry-After.
- `apps/web/test/wf6-compose-smoke.spec.ts:203–211,359–379` adds the inactive profile message and a signed-in enrollment at a second clinic with no password field. The original workflow remains intact.

### Eleven isolated spot reverts

For each row below, one guard was removed from `apps/api/src/modules/`. Ran `pnpm --filter @clinik/api exec vitest run test/http/m6-portal.e2e.spec.ts --reporter=verbose -t <case>`. Every run exited 1 on a builder assertion without loading an Opus test. A finally block restored the original bytes. The SHA-256 values were compared again after the last mutation. Output excerpts omit the session selector.

#### 1. pending records · `portal/portal.controller.ts`

```text
before    BE8B597628EC954B26CE21A1043D9242D04613690073FAEEEE48190AF4AC6636
mutated   16B69EB0B7F8C25F63A778B1C86B29B6C3277F37A2AA79B8707142C16B9AA525
restored  BE8B597628EC954B26CE21A1043D9242D04613690073FAEEEE48190AF4AC6636
FAIL  test/http/m6-portal.e2e.spec.ts > M6 portal > D5 exact visit schema and SOAP exclusion, released summaries, confirmed diagnoses, signed prescriptions and released labs
AssertionError: expected [ { …(3) }, { …(8) } ] to deeply equal []
Tests  1 failed | 21 skipped (22)
```

#### 2. pending download · `portal/portal.controller.ts`

```text
before    BE8B597628EC954B26CE21A1043D9242D04613690073FAEEEE48190AF4AC6636
mutated   BBE0E64E93F47F3D9B4F2CCC0B456C01E1B9192AFD1BE31AF180BD519F46A6D9
restored  BE8B597628EC954B26CE21A1043D9242D04613690073FAEEEE48190AF4AC6636
FAIL  test/http/m6-portal.e2e.spec.ts > M6 portal > D5 exact visit schema and SOAP exclusion, released summaries, confirmed diagnoses, signed prescriptions and released labs
Error: expected 404 "Not Found", got 200 "OK"
Tests  1 failed | 21 skipped (22)
```

#### 3. prescription notes · `portal/records.ts`

```text
before    9E3E4BC72D16BD8AF44FFB75C7F229A9B6AD1E331E8954E4827B7A0093E9E2B9
mutated   D8BDE05EB151B5D1689CD7B4923988EB52E932A2F132149A543E834F84B106BF
restored  9E3E4BC72D16BD8AF44FFB75C7F229A9B6AD1E331E8954E4827B7A0093E9E2B9
FAIL  test/http/m6-portal.e2e.spec.ts > M6 portal > D5 exact visit schema and SOAP exclusion, released summaries, confirmed diagnoses, signed prescriptions and released labs
AssertionError: expected [ 'items', 'notes', 'signedAt', …(1) ] to deeply equal [ 'items', 'signedAt', 'status' ]
Tests  1 failed | 21 skipped (22)
```

#### 4. pending activation · `identity/auth-profile.service.ts`

```text
before    DCE28C9B12464649E119073FE296F09F25EE0A3EEB57D3AAD5AE051DD76F3CBC
mutated   9AD2A2834C5129C7309D3EA5D3296CDCCB2718F563DDB40EBF3160B6159C8182
restored  DCE28C9B12464649E119073FE296F09F25EE0A3EEB57D3AAD5AE051DD76F3CBC
FAIL  test/http/m6-portal.e2e.spec.ts > M6 portal > R6 disabled logins cannot be activated or reset by another registration
AssertionError: expected [ { status: 'active' } ] to deeply equal [ { status: 'disabled' } ]
Tests  1 failed | 1 passed | 20 skipped (22)
```

#### 5. session selector · `portal/portal-access.ts`

```text
before    A13F568D8D554F3B0E519D53EA0937F0AAF6A34BBAC081F1BF922AD50C56CE85
mutated   5CE31B4049841EDD4AAA2E4106D1ECAC40426BC95BDDBC47976E71395F809F7A
restored  A13F568D8D554F3B0E519D53EA0937F0AAF6A34BBAC081F1BF922AD50C56CE85
FAIL  test/http/m6-portal.e2e.spec.ts > M6 portal > R6 selectors are session bound and a linked platform admin remains excluded
AssertionError: expected '[session selector]' not to be '[session selector]' // Object.is equality
Tests  1 failed | 21 skipped (22)
```

#### 6. cancel status · `scheduling/appointment.service.ts`

```text
before    7163778C3531E399FC6F2C596B8F2A9FB2D8900E0DFB80EB042659A9D9DDDF4C
mutated   B6C2B67A66551F5791896210CB3E00E52619F53A8248B4F4DEA0917C008811EC
restored  7163778C3531E399FC6F2C596B8F2A9FB2D8900E0DFB80EB042659A9D9DDDF4C
FAIL  test/http/m6-portal.e2e.spec.ts > M6 portal > R6 checked-in appointments cannot be cancelled more than a day ahead
AssertionError: expected true to be false // Object.is equality
Tests  1 failed | 21 skipped (22)
```

#### 7. platform exclusion · `portal/portal.controller.ts`

```text
before    BE8B597628EC954B26CE21A1043D9242D04613690073FAEEEE48190AF4AC6636
mutated   901C1F0E28BC9EA522B1408BA6154BC4FBBC74EC0BC46902641FBE5F9411CC98
restored  BE8B597628EC954B26CE21A1043D9242D04613690073FAEEEE48190AF4AC6636
FAIL  test/http/m6-portal.e2e.spec.ts > M6 portal > R6 selectors are session bound and a linked platform admin remains excluded
Error: expected 404 "Not Found", got 200 "OK"
Tests  1 failed | 21 skipped (22)
```

#### 8. re-registration · `portal/registration.service.ts`

```text
before    76EE16EE0E404F604269597E7706B2DC6DCC0F33F9BA61C430E311DDB62801D0
mutated   24025E3D01ABC4C4FC2356B99B06788F3F109C877DDB9582F39EBDCF842FD01F
restored  76EE16EE0E404F604269597E7706B2DC6DCC0F33F9BA61C430E311DDB62801D0
FAIL  test/http/m6-portal.e2e.spec.ts > M6 portal > R6 lost registration after 25h rotates credentials and every live verification link
Error: expected 401 "Unauthorized", got 200 "OK"
Tests  1 failed | 21 skipped (22)
```

#### 9. takeover · `tenancy/invitation.service.ts`

```text
before    43CEEBC40A1B2AA0D72EBBDF87FF8553628ED4D25DB87161502269175416F049
mutated   2000353BCB8BB229D7543351B80013DC47DD50F27C7CA5D918C48592C1E692DF
restored  43CEEBC40A1B2AA0D72EBBDF87FF8553628ED4D25DB87161502269175416F049
FAIL  test/http/m6-portal.e2e.spec.ts > M6 portal > R6 invitation takeover by doctor invalidates credentials, old links and tokens
Error: expected 204 "No Content", got 401 "Unauthorized"
Tests  1 failed | 21 skipped (22)
```

#### 10. cap · `scheduling/appointment.service.ts`

```text
before    7163778C3531E399FC6F2C596B8F2A9FB2D8900E0DFB80EB042659A9D9DDDF4C
mutated   40E302D963E08F40BEE3D05354DD3F9E72DDAC217BCD05F0136FDA51527BF3EB
restored  7163778C3531E399FC6F2C596B8F2A9FB2D8900E0DFB80EB042659A9D9DDDF4C
FAIL  test/http/m6-portal.e2e.spec.ts > M6 portal > R6 pending limit serializes concurrent bookings, permits replay and releases capacity
AssertionError: expected [ 201, 201 ] to deeply equal [ 201, 422 ]
Tests  1 failed | 21 skipped (22)
```

#### 11. timing · `portal/registration.service.ts`

```text
before    76EE16EE0E404F604269597E7706B2DC6DCC0F33F9BA61C430E311DDB62801D0
mutated   CE2601C779CCA2FA95F6C3C1341EF8B8BE16060058C7FD59C8E8322E20E04302
restored  76EE16EE0E404F604269597E7706B2DC6DCC0F33F9BA61C430E311DDB62801D0
R6 medians (new/duplicate/pending/active ms) 49.25 / 49.54 / 47.73 / 34.68
FAIL  test/http/m6-portal.e2e.spec.ts > M6 portal > R6 registration timing stays within three milliseconds across medians
AssertionError: expected 14.857299999999668 to be less than or equal to 3
Tests  1 failed | 21 skipped (22)
```

### WF-1 through WF-6 on the final code

After owner confirmation, used the fixed project `clinik-smoke` with the documented subnet override 172.29.31.0/24, web IP 172.29.31.10, fake Stripe and Daily, synthetic Mailpit messages and the CI Synthea fixture. The local process used `GITHUB_ACTIONS=true` for the existing WF-2 and WF-3 guards. The standard Docker build used the repository's frozen manifests. No host package installation. The isolated database applied 0013, rolled it back and applied it again. The web proxy returned 200 after recovery. No schema changes were needed.

The first pass completed with zero PHI matches in 1,077 service log lines. After clarifying the booking limit, rebuilt fresh and ran these commands in CI order. Each exited 0.

```text
$ node scripts/wf1-compose-smoke.mjs
WF-1 passed.

$ pnpm exec playwright test apps/web/test/auth-form-security.spec.ts apps/web/test/audit/security-headers.spec.ts --workers=1
Running 31 tests using 1 worker

(node:13016) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
(Use `node --trace-warnings ...` to show where the warning was created)
  ok  1 apps\web\test\audit\security-headers.spec.ts:19:1 › video room and join documents alone allow media and the configured Daily iframe (200ms)
  ok  2 apps\web\test\audit\security-headers.spec.ts:45:3 › /login sends anti-framing, nosniff and no framework banner (27ms)
  ok  3 apps\web\test\audit\security-headers.spec.ts:45:3 › /forgot-password sends anti-framing, nosniff and no framework banner (14ms)
  ok  4 apps\web\test\audit\security-headers.spec.ts:45:3 › /app sends anti-framing, nosniff and no framework banner (12ms)
  ok  5 apps\web\test\audit\security-headers.spec.ts:45:3 › /admin/organizations sends anti-framing, nosniff and no framework banner (10ms)
  ok  6 apps\web\test\audit\security-headers.spec.ts:45:3 › /o/any/settings/members sends anti-framing, nosniff and no framework banner (16ms)
  ok  7 apps\web\test\audit\security-headers.spec.ts:45:3 › /portal sends anti-framing, nosniff and no framework banner (12ms)
  ok  8 apps\web\test\audit\security-headers.spec.ts:58:1 › API responses do not send X-Powered-By and send nosniff (27ms)
  ok  9 apps\web\test\audit\security-headers.spec.ts:64:1 › Referrer-Policy no-referrer is sent as an HTTP header on token pages (57ms)
  ok 10 apps\web\test\audit\security-headers.spec.ts:72:1 › Swagger UI is not published through the web origin (21ms)
  ok 11 apps\web\test\audit\security-headers.spec.ts:91:3 › clickjacking › the login form cannot be rendered inside a cross-origin frame (3.2s)
  ok 12 apps\web\test\auth-form-security.spec.ts:37:3 › Sign in blocks native submission before hydration (203ms)
  ok 13 apps\web\test\auth-form-security.spec.ts:37:3 › Send reset link blocks native submission before hydration (161ms)
  ok 14 apps\web\test\auth-form-security.spec.ts:37:3 › Save new password blocks native submission before hydration (168ms)
  ok 15 apps\web\test\auth-form-security.spec.ts:73:3 › Invitation acceptance has no password form before hydration (126ms)
  ok 16 apps\web\test\auth-form-security.spec.ts:73:3 › Ownership transfer has no password form before hydration (113ms)
  ok 17 apps\web\test\auth-form-security.spec.ts:91:1 › unexpected credential parameters vanish without appearing on the page (210ms)
  ok 18 apps\web\test\auth-form-security.spec.ts:110:3 › auth query allowlist strips every unexpected parameter on /login (245ms)
  ok 19 apps\web\test\auth-form-security.spec.ts:110:3 › auth query allowlist strips every unexpected parameter on /reset-password (265ms)
  ok 20 apps\web\test\auth-form-security.spec.ts:110:3 › auth query allowlist strips every unexpected parameter on /verify-email (224ms)
  ok 21 apps\web\test\auth-form-security.spec.ts:110:3 › auth query allowlist strips every unexpected parameter on /forgot-password (193ms)
  ok 22 apps\web\test\auth-form-security.spec.ts:110:3 › auth query allowlist strips every unexpected parameter on /invite (195ms)
  ok 23 apps\web\test\auth-form-security.spec.ts:110:3 › auth query allowlist strips every unexpected parameter on /invite/synthetic-invitation-token (230ms)
  ok 24 apps\web\test\auth-form-security.spec.ts:119:1 › login retains only a valid reason and same-origin next path (497ms)
  ok 25 apps\web\test\auth-form-security.spec.ts:170:1 › reset by Enter sends the captured link token and shows completion (270ms)
  ok 26 apps\web\test\auth-form-security.spec.ts:191:1 › login by Enter submits credentials only in the POST body (270ms)
  ok 27 apps\web\test\auth-form-security.spec.ts:209:1 › forgot password by Enter submits the email only in the POST body (238ms)
  ok 28 apps\web\test\auth-form-security.spec.ts:228:3 › invitation by Enter keeps the token for an unregistered account (273ms)
  ok 29 apps\web\test\auth-form-security.spec.ts:228:3 › invitation by Enter keeps the token for an existing account (334ms)
  ok 30 apps\web\test\auth-form-security.spec.ts:297:1 › ownership transfer by Enter submits the current password only in the POST body (561ms)
  ok 31 apps\web\test\auth-form-security.spec.ts:319:1 › double-clicking Confirm transfer sends exactly one ownership transfer request (528ms)

  31 passed (11.8s)

$ pnpm exec playwright test apps/web/test/wf2-compose-smoke.spec.ts --workers=1
Running 1 test using 1 worker

(node:11736) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
(Use `node --trace-warnings ...` to show where the warning was created)
  ok 1 apps\web\test\wf2-compose-smoke.spec.ts:208:1 › WF-2 receptionist books and moves a series, then the doctor completes the visit (27.4s)

  1 passed (30.4s)

$ pnpm exec playwright test apps/web/test/wf3-compose-smoke.spec.ts --workers=1
Running 1 test using 1 worker

(node:17164) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
(Use `node --trace-warnings ...` to show where the warning was created)
WF-3 Synthea counts {"bundles":6,"resources":{"Patient":{"inserted":6,"alreadyPresent":0},"Encounter":{"inserted":362,"alreadyPresent":0},"Condition":{"inserted":207,"alreadyPresent":0},"AllergyIntolerance":{"inserted":9,"alreadyPresent":0},"MedicationRequest":{"inserted":194,"alreadyPresent":0},"Observation":{"inserted":2835,"alreadyPresent":0}},"skipped":{"CareTeam":18,"CarePlan":18,"DiagnosticReport":596,"DocumentReference":362,"Claim":556,"ExplanationOfBenefit":556,"Immunization":73,"Procedure":856,"Device":29,"SupplyDelivery":143,"ImagingStudy":20,"Medication":27,"MedicationAdministration":27,"Provenance":6},"failedBundles":[]}
WF-3 Synthea counts {"bundles":6,"resources":{"Patient":{"inserted":0,"alreadyPresent":6},"Encounter":{"inserted":0,"alreadyPresent":362},"Condition":{"inserted":0,"alreadyPresent":207},"AllergyIntolerance":{"inserted":0,"alreadyPresent":9},"MedicationRequest":{"inserted":0,"alreadyPresent":194},"Observation":{"inserted":0,"alreadyPresent":2835}},"skipped":{"CareTeam":18,"CarePlan":18,"DiagnosticReport":596,"DocumentReference":362,"Claim":556,"ExplanationOfBenefit":556,"Immunization":73,"Procedure":856,"Device":29,"SupplyDelivery":143,"ImagingStudy":20,"Medication":27,"MedicationAdministration":27,"Provenance":6},"failedBundles":[]}
  ok 1 apps\web\test\wf3-compose-smoke.spec.ts:142:1 › WF-3 doctors document and complete a visit, then the owner verifies chart access (13.5s)

  1 passed (16.5s)

$ pnpm exec playwright test apps/web/test/wf4-compose-smoke.spec.ts --workers=1
Running 1 test using 1 worker

(node:16632) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
(Use `node --trace-warnings ...` to show where the warning was created)
WF-4 booking, portal invite, login and waiting passed
WF-4 participant tokens, colleague denial, chart and bidirectional chat passed
WF-4 prescription and SOAP signed, call ended, visit completed and expired token refused
  ok 1 apps\web\test\wf4-compose-smoke.spec.ts:96:1 › WF-4 doctor and linked patient hold a private video visit with chat and complete it (14.4s)

  1 passed (17.4s)

$ pnpm exec playwright test apps/web/test/wf5-compose-smoke.spec.ts --workers=1
Running 1 test using 1 worker

(node:11336) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
(Use `node --trace-warnings ...` to show where the warning was created)
WF-5 catalogue, invoice issue and partial payment passed
WF-5 checkout, tampered and replayed webhooks, and webhook-only settlement passed
  ok 1 apps\web\test\wf5-compose-smoke.spec.ts:124:1 › WF-5 bill a visit, take a partial payment, and settle the rest through Stripe Checkout (8.5s)

  1 passed (11.0s)

$ pnpm exec playwright test apps/web/test/wf6-compose-smoke.spec.ts --workers=1
Running 1 test using 1 worker

(node:25140) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
(Use `node --trace-warnings ...` to show where the warning was created)
WF-6 registration, Mailpit verification, login and desk verification passed
WF-6 patient isolation, portal booking, cancellation and 24-hour refusal passed
WF-6 closed visit, released summary, confirmed diagnosis, signed prescription, released lab and SOAP exclusion passed
WF-6 fake checkout, signed webhook, payment history and 360 px axe checks passed
WF-6 no active profile and signed-in second clinic enrollment passed
  ok 1 apps\web\test\wf6-compose-smoke.spec.ts:138:1 › WF-6 self-registration through settlement on a mobile portal (13.3s)

  1 passed (16.2s)
```

The final `pnpm phi:log-scan` on API, web, worker and PostgreSQL output reported `Log 1: 1077 lines, 0 matching lines`. After each run, `docker compose -p clinik-smoke down -v --rmi local` removed the containers, two volumes, network and four local images. Project-filtered resource lists were empty.

### Final Git status for the review fixes

The worktree includes the uncommitted original build, the independent review and these fixes.

```text
$ git status --short
 M .github/workflows/ci.yml
 M apps/api/openapi/openapi.json
 M apps/api/src/app.module.ts
 M apps/api/src/core/audit/audit-reader.ts
 M apps/api/src/modules/billing/billing.controller.ts
 M apps/api/src/modules/billing/billing.dto.ts
 M apps/api/src/modules/billing/index.ts
 M apps/api/src/modules/billing/portal-billing.service.ts
 M apps/api/src/modules/files/files.service.ts
 M apps/api/src/modules/identity/auth-profile.service.ts
 M apps/api/src/modules/identity/auth.controller.ts
 M apps/api/src/modules/notifications/auth-mailer.ts
 M apps/api/src/modules/patients/index.ts
 M apps/api/src/modules/patients/patient.service.ts
 M apps/api/src/modules/scheduling/appointment-rules.ts
 M apps/api/src/modules/scheduling/appointment.service.ts
 M apps/api/src/modules/scheduling/index.ts
 M apps/api/src/modules/telehealth/telehealth.controller.ts
 M apps/api/src/modules/telehealth/telehealth.service.ts
 M apps/api/src/modules/tenancy/index.ts
 M apps/api/src/modules/tenancy/invitation.service.ts
 M apps/api/test/fixtures/rbac-matrix.ts
 M apps/api/test/http/m2a-route-coverage.e2e.spec.ts
 M apps/api/test/http/m4-telehealth.e2e.spec.ts
 M apps/api/test/http/route-coverage.e2e.spec.ts
 M apps/api/test/unit/__snapshots__/rbac.spec.ts.snap
 M apps/web/src/app/portal/page.tsx
 M apps/web/src/features/billing/portal-billing.tsx
 M apps/web/src/features/emr/patient-chart.tsx
 M apps/web/src/features/m1/audit.tsx
 M apps/web/src/features/telehealth/portal.tsx
 M apps/web/src/lib/api-client/problems.ts
 M apps/web/src/lib/api-client/schema.d.ts
 M apps/web/test/unit/m5-web.spec.tsx
 M as-built/AS_BUILT.md
 M as-built/BACKLOG.md
 M as-built/LOCAL_DEV_NOTES.md
 M as-built/STATUS.md
 M as-built/adr/README.md
 M packages/shared/src/rbac.ts
 M scripts/phi-log-scan.mjs
?? apps/api/src/modules/identity/pending-registration.ts
?? apps/api/src/modules/portal/
?? apps/api/test/db/m6-review.int.spec.ts
?? apps/api/test/http/m6-portal.e2e.spec.ts
?? apps/api/test/http/m6-review.e2e.spec.ts
?? apps/web/src/app/portal/[clinicId]/register/
?? apps/web/src/app/portal/video-visits/
?? apps/web/src/features/portal/
?? apps/web/test/unit/m6-review.spec.tsx
?? apps/web/test/wf6-compose-smoke.spec.ts
?? as-built/M6_VERIFICATION.md
?? as-built/adr/D63-patient-registration.md
?? as-built/adr/D64-duplicate-handling.md
?? as-built/adr/D65-cancellation-window.md
?? as-built/audits/2026-12-21-m6-review.md
```

New files inside collapsed directories follow.

```text
?? apps/api/src/modules/portal/index.ts
?? apps/api/src/modules/portal/portal-access.ts
?? apps/api/src/modules/portal/portal.controller.ts
?? apps/api/src/modules/portal/portal.dto.ts
?? apps/api/src/modules/portal/records.ts
?? apps/api/src/modules/portal/registration.service.ts
?? apps/web/src/app/portal/[clinicId]/register/page.tsx
?? apps/web/src/app/portal/video-visits/page.tsx
?? apps/web/src/features/portal/booking.tsx
?? apps/web/src/features/portal/common.tsx
?? apps/web/src/features/portal/portal.tsx
?? apps/web/src/features/portal/records.tsx
?? apps/web/src/features/portal/register.tsx
```

## Initial build · Existing test changes

The following sections preserve the 2026-12-20 build evidence. No review or probe file was changed in that initial build.

| File and new line                                                    | Old                                                            | New                                                                                                                                                                                                                     |
| -------------------------------------------------------------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/api/test/fixtures/rbac-matrix.ts:732–748`                      | No M6 rows                                                     | Add patient Own for portal.appointment.book, portal.appointment.cancel, portal.appointment.read, portal.profile.read and portal.record.read.                                                                            |
| `apps/api/test/unit/__snapshots__/rbac.spec.ts.snap:116–118,120–121` | No M6 entries                                                  | Add the same five Own grants to the patient snapshot.                                                                                                                                                                   |
| `apps/api/test/http/route-coverage.e2e.spec.ts:20–21`                | No public portal routes                                        | Add exactly GET /api/v1/portal/orgs/:slug and POST /api/v1/portal/orgs/:slug/register.                                                                                                                                  |
| `apps/api/test/http/m2a-route-coverage.e2e.spec.ts:90–91`            | M2b staff slots and availability only                          | Add GET /api/v1/portal/orgs/:slug/branches/:branchId/slots with portal.appointment.read.                                                                                                                                |
| `apps/api/test/http/m2a-route-coverage.e2e.spec.ts:141–148`          | Staff appointment routes only                                  | Add GET and POST /api/v1/portal/profiles/:patientId/appointments with portal.appointment.read and portal.appointment.book respectively, and POST /api/v1/portal/appointments/:id/cancel with portal.appointment.cancel. |
| `apps/api/test/http/m4-telehealth.e2e.spec.ts:743–745`               | Select video routes by taking all portal paths except invoices | Select those same M4 routes by /portal/clinics/ prefix or /portal/video-visits. Keep the matcher and staff-route sweep. The M6 suite enumerates the complete portal.                                                    |
| `apps/web/test/unit/m5-web.spec.tsx:154`                             | Invoice fixture omitted history                                | Add `payments: []` to match the expanded API shape.                                                                                                                                                                     |

## Spot reverts

Each edit was applied in isolation under `apps/api/src/modules/`. Ran the matching case from `pnpm --filter @clinik/api exec vitest run test/http/m6-portal.e2e.spec.ts -t <case>`. Each run exited 1. The original bytes were written back in a finally block. Hashes are SHA-256. Registration checks were repeated after adding the future-birth-date test.

### link · `portal/portal-access.ts`

```text
- selector.reference !== reference
+ false
before   A13F568D8D554F3B0E519D53EA0937F0AAF6A34BBAC081F1BF922AD50C56CE85
mutated  9775AED36D4B1C8C556DDF7796EA167BF980F334C042F823A17CE65E9FBAC82D
restored A13F568D8D554F3B0E519D53EA0937F0AAF6A34BBAC081F1BF922AD50C56CE85
× D25 enumerates every portal route, with same-clinic and cross-clinic isolation 2170ms
AssertionError: /api/v1/portal/profiles/:patientId/appointments: expected 200 to be 404 // Object.is equality
Tests  1 failed | 9 skipped (10)
```

### soap · `portal/records.ts`

```text
- startedAt,
+ startedAt, subjective: null,
before   D01688F99D32B69689275D157513A493F7D121C6223DF2A9844132629D438EC0
mutated  03A7966F5DF8689D4639A054332E0F27A518EA0729A06305D3561021BBD03EAF
restored D01688F99D32B69689275D157513A493F7D121C6223DF2A9844132629D438EC0
× D5 exact visit schema and SOAP exclusion, released summaries, confirmed diagnoses, signed prescriptions and released labs 1564ms
AssertionError: expected 'subjective' not to match /subjective|objective|assessment|plan…/i
Tests  1 failed | 9 skipped (10)
```

### labs · `portal/records.ts`

```text
- isNotNull(lab.releasedToPatientAt),
+ undefined,
before   D01688F99D32B69689275D157513A493F7D121C6223DF2A9844132629D438EC0
mutated  BA0B0FD723B3FB07580D08D505D3F7670AB4EC6F06D7C0BAF4239863CB38A13F
restored D01688F99D32B69689275D157513A493F7D121C6223DF2A9844132629D438EC0
× D5 exact visit schema and SOAP exclusion, released summaries, confirmed diagnoses, signed prescriptions and released labs 1953ms
AssertionError: expected [ 'hidden', 'shown' ] to deeply equal [ 'shown' ]
Tests  1 failed | 9 skipped (10)
```

### summary · `portal/records.ts`

```text
- case when ${e.patientSummaryReleasedAt} is not null then
+ case when true then
before   D01688F99D32B69689275D157513A493F7D121C6223DF2A9844132629D438EC0
mutated  4C1121D0D5148B29E3E8F5760AB6AB586270054E29CE34B8D83128F0AE13616E
restored D01688F99D32B69689275D157513A493F7D121C6223DF2A9844132629D438EC0
× D5 exact visit schema and SOAP exclusion, released summaries, confirmed diagnoses, signed prescriptions and released labs 1615ms
AssertionError: expected [ { …(8) } ] to deeply equal [ { startedAt: Any<String>, …(6) } ]
Tests  1 failed | 9 skipped (10)
```

### diagnosis · `portal/records.ts`

```text
- eq(d.verificationStatus, 'confirmed'),
+ undefined,
before   D01688F99D32B69689275D157513A493F7D121C6223DF2A9844132629D438EC0
mutated  7A8ACF5E2F9E0EA61CFC5FF8263E970F02BFE618C8CCAD54CC4B7F92CAD2FDC8
restored D01688F99D32B69689275D157513A493F7D121C6223DF2A9844132629D438EC0
× D5 exact visit schema and SOAP exclusion, released summaries, confirmed diagnoses, signed prescriptions and released labs 1119ms
AssertionError: expected [ …(4) ] to deeply equal [ { code: 'I10', …(4) } ]
Tests  1 failed | 9 skipped (10)
```

### response · `portal/registration.service.ts`

```text
- return { accepted: true };
+ return { accepted: true, matches: [] };
before   6BF50DE490BE7AFB90744382AFE65F0784B051C06062B67F1FEAA106166225F8
mutated  79AE7BCCC9CE0145BF06A865EE9BF70DADE2A52DA65FFE8B58A190B6EAD4AF06
restored 6BF50DE490BE7AFB90744382AFE65F0784B051C06062B67F1FEAA106166225F8
× D64 identical registration response and staff-only matches; existing account gets a reminder 1360ms
AssertionError: expected '{"accepted":true,"matches":[]}' to be '{"accepted":true}' // Object.is equality
Tests  1 failed | 10 skipped (11)
```

### email · `portal/registration.service.ts`

```text
- passwordHash, status: 'pending'
+ passwordHash, status: 'active'
before   6BF50DE490BE7AFB90744382AFE65F0784B051C06062B67F1FEAA106166225F8
mutated  4418328942F0160967F7E7604F43928C4134736F8FFD3AF50AE892AF59D41A62
restored 6BF50DE490BE7AFB90744382AFE65F0784B051C06062B67F1FEAA106166225F8
× D63 blocks sign-in until verification, then lets the authenticated user add another clinic 1058ms
Error: expected 401 "Unauthorized", got 200 "OK"
Tests  1 failed | 10 skipped (11)
```

### window · `scheduling/appointment.service.ts`

```text
- now.getTime() > dayMs
+ now.getTime() >= dayMs
before   A03BF4B09DABF5CACF2FC64EC94C5D447591387876D2F1AE390C0A3ED7307C12
mutated  470AAF3BF78BFB8DB9DFA03544B90EFCAE3BA685C7C4A48CF3D060D97A1DB082
restored A03BF4B09DABF5CACF2FC64EC94C5D447591387876D2F1AE390C0A3ED7307C12
× D65 refuses exactly 24 hours, cancels a later video visit, reminder and room 1667ms
Error: expected 422 "Unprocessable Entity", got 200 "OK"
Tests  1 failed | 9 skipped (10)
```

### idempotency · `scheduling/appointment.service.ts`

```text
- if (previous && previous.expiresAt > now)
+ if (!portal && previous && previous.expiresAt > now)
before   A03BF4B09DABF5CACF2FC64EC94C5D447591387876D2F1AE390C0A3ED7307C12
mutated  9E4FBA6E22B4ECA4B8380D729DA43648B6599F9E3604F437AA05538725C04CCC
restored A03BF4B09DABF5CACF2FC64EC94C5D447591387876D2F1AE390C0A3ED7307C12
× D23 concurrent booking replay, D40 overlaps and R5 pending patient 1827ms
Error: expected 201 "Created", got 409 "Conflict"
Tests  1 failed | 9 skipped (10)
```

## Two consecutive full test passes

An earlier run passed 939 API cases and failed two M2 route inventories. Both expectations now include the four new portal route and permission pairs above. The four inventory tests passed on rerun. A separate web run timed out during Chromium's 3-second page setup before one booking test. Kept the test and timeout unchanged. Set `VITEST_MAX_WORKERS=5` for each final `pnpm test` to reduce memory pressure. Both complete runs exited 0.

| Local time on 2026-12-20 (IST) | API                           | Web                          | PHI scanner             |
| ------------------------------ | ----------------------------- | ---------------------------- | ----------------------- |
| 07:05:33–07:14:31              | 941/941 in 86 files, 460.81 s | 198/198 in 23 files, 72.51 s | 6,968 lines, 0 matching |
| 07:14:38–07:24:08              | 941/941 in 86 files, 509.54 s | 198/198 in 23 files, 56.68 s | 6,968 lines, 0 matching |

Before and after each pass, SHA-256 checks covered all 48 changed and untracked paths outside `as-built/`, including the tests, generated files and workflow. Both local manifests of hashes and paths had SHA-256 `3389EFB87FAA1FD19B66692909E68773EA7CAA85690CA140607185F316B7178C`. Only the as-built notes were updated after the second run.

## Repository checks

| Check                                                                                      | Result                                                                                                                                                       |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pnpm lint`, `pnpm typecheck`, `pnpm boundary:check`, `pnpm build`, `git diff --check`     | Verified                                                                                                                                                     |
| `pnpm audit --prod`                                                                        | Verified. No known vulnerabilities found.                                                                                                                    |
| `pnpm format:check`                                                                        | Partial. The only warning was `.github/modernize/.runtime/agent-hooks/guardModernizeDelegation.mjs`, a pre-existing ignored file outside M6. Left untouched. |
| `pnpm format:check '!.github/modernize/.runtime/agent-hooks/guardModernizeDelegation.mjs'` | Verified. All matched files use Prettier code style.                                                                                                         |
| `pnpm exec prettier --write --ignore-unknown` with all changed and new paths               | Verified. Repository exclusions apply to the generated snapshots.                                                                                            |

The pre-build, post-build and explicit `pnpm api:openapi` and `pnpm api:client` regeneration hashes were identical.

```text
AFC003F1E06D15DDB453FD2CF2D48EE34B93297E7B20BECB426BDE12877A08DB  apps/api/openapi/openapi.json
C266CEBA50DCB074B8BA9BD48D106BE88C535ADE09B67622BF066F2F66BC053B  apps/web/src/lib/api-client/schema.d.ts
```

## Changed files and Git status

```text
$ git status --short
 M .github/workflows/ci.yml
 M apps/api/openapi/openapi.json
 M apps/api/src/app.module.ts
 M apps/api/src/modules/billing/billing.controller.ts
 M apps/api/src/modules/billing/billing.dto.ts
 M apps/api/src/modules/billing/index.ts
 M apps/api/src/modules/billing/portal-billing.service.ts
 M apps/api/src/modules/files/files.service.ts
 M apps/api/src/modules/identity/auth-profile.service.ts
 M apps/api/src/modules/identity/auth.controller.ts
 M apps/api/src/modules/notifications/auth-mailer.ts
 M apps/api/src/modules/patients/index.ts
 M apps/api/src/modules/patients/patient.service.ts
 M apps/api/src/modules/scheduling/appointment-rules.ts
 M apps/api/src/modules/scheduling/appointment.service.ts
 M apps/api/src/modules/scheduling/index.ts
 M apps/api/src/modules/telehealth/telehealth.controller.ts
 M apps/api/src/modules/telehealth/telehealth.service.ts
 M apps/api/src/modules/tenancy/index.ts
 M apps/api/src/modules/tenancy/invitation.service.ts
 M apps/api/test/fixtures/rbac-matrix.ts
 M apps/api/test/http/m2a-route-coverage.e2e.spec.ts
 M apps/api/test/http/m4-telehealth.e2e.spec.ts
 M apps/api/test/http/route-coverage.e2e.spec.ts
 M apps/api/test/unit/__snapshots__/rbac.spec.ts.snap
 M apps/web/src/app/portal/page.tsx
 M apps/web/src/features/billing/portal-billing.tsx
 M apps/web/src/features/telehealth/portal.tsx
 M apps/web/src/lib/api-client/problems.ts
 M apps/web/src/lib/api-client/schema.d.ts
 M apps/web/test/unit/m5-web.spec.tsx
 M as-built/AS_BUILT.md
 M as-built/BACKLOG.md
 M as-built/LOCAL_DEV_NOTES.md
 M as-built/STATUS.md
 M as-built/adr/README.md
 M packages/shared/src/rbac.ts
 M scripts/phi-log-scan.mjs
?? apps/api/src/modules/portal/
?? apps/api/test/http/m6-portal.e2e.spec.ts
?? apps/web/src/app/portal/[clinicId]/register/
?? apps/web/src/app/portal/video-visits/
?? apps/web/src/features/portal/
?? apps/web/test/wf6-compose-smoke.spec.ts
?? as-built/M6_VERIFICATION.md
?? as-built/adr/D63-patient-registration.md
?? as-built/adr/D64-duplicate-handling.md
?? as-built/adr/D65-cancellation-window.md
```

Expanded paths inside the untracked directories from `git status --short -uall` follow.

```text
?? apps/api/src/modules/portal/index.ts
?? apps/api/src/modules/portal/portal-access.ts
?? apps/api/src/modules/portal/portal.controller.ts
?? apps/api/src/modules/portal/portal.dto.ts
?? apps/api/src/modules/portal/records.ts
?? apps/api/src/modules/portal/registration.service.ts
?? apps/web/src/app/portal/[clinicId]/register/page.tsx
?? apps/web/src/app/portal/video-visits/page.tsx
?? apps/web/src/features/portal/booking.tsx
?? apps/web/src/features/portal/common.tsx
?? apps/web/src/features/portal/portal.tsx
?? apps/web/src/features/portal/records.tsx
?? apps/web/src/features/portal/register.tsx
```

## Owner browser checks

Use the [Mailpit steps](LOCAL_DEV_NOTES.md#m6--self-registration-with-mailpit) with synthetic data. These are suggested manual checks for the owner.

1. At 360 px and desktop widths use the registration form, test invalid inputs and check that typed values survive a rejected request. Verify by email and sign in.
2. Register with the same account at another clinic while signed in. Switch profiles. Confirm no previous clinic data lingers and no patient details appear in the URL, title or browser storage.
3. Book a pending patient's appointment in branch-local time. Try the cancellation boundary, inspect the desk queue and use a video visit with the fake provider.
4. Release a summary and a lab with a report. Compare the patient chart with the signed staff note. Check the generic download name and the absence of SOAP content.
5. Check unpaid, partial, paid and void bills. Follow fake checkout through a signed test webhook, then inspect the payment history and keyboard focus.

## Live Compose output

The owner confirmed `clinik-os` was stopped. Ran locally on `clinik-smoke` only with fake Stripe and Daily, synthetic data, Mailpit and the CI fixture directory. The local process set `GITHUB_ACTIONS=true` for WF-2 and WF-3's existing test guards. The default subnet was occupied. The documented Compose overrides used 172.29.31.0/24 and web address 172.29.31.10. Used the repository Dockerfile and existing dependency declarations. The Docker build resolved runtime packages in its image build stages. No workspace installation or dependency changes.

The first WF-6 pass timed out on a label lookup. The test now uses accessible combobox names. A second attempt measured button colors during a navigation transition. The axe check waits for CSS transitions to finish with all rules enabled. The repeat passed. The first service log scan found 0 matches in 1,621 lines.

For the final run, recreated fresh smoke volumes with the same application images, verified the web proxy (HTTP 200), unpublished API port, MinIO and worker startup, rolled back and reapplied 0013 and observed HTTP 200 on recovery. M6 requires no migration. All commands below exited 0 in sequence. After the scan, `docker compose -p clinik-smoke down -v --rmi local` removed the smoke containers, both volumes, network and four local images. The project-filtered container, volume and network lists were empty.

```text
$ node scripts/wf1-compose-smoke.mjs
WF-1 passed.

$ pnpm exec playwright test apps/web/test/auth-form-security.spec.ts apps/web/test/audit/security-headers.spec.ts --workers=1
Running 31 tests using 1 worker

(node:11332) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
(Use `node --trace-warnings ...` to show where the warning was created)
  ok  1 apps\web\test\audit\security-headers.spec.ts:19:1 › video room and join documents alone allow media and the configured Daily iframe (281ms)
  ok  2 apps\web\test\audit\security-headers.spec.ts:45:3 › /login sends anti-framing, nosniff and no framework banner (56ms)
  ok  3 apps\web\test\audit\security-headers.spec.ts:45:3 › /forgot-password sends anti-framing, nosniff and no framework banner (22ms)
  ok  4 apps\web\test\audit\security-headers.spec.ts:45:3 › /app sends anti-framing, nosniff and no framework banner (18ms)
  ok  5 apps\web\test\audit\security-headers.spec.ts:45:3 › /admin/organizations sends anti-framing, nosniff and no framework banner (18ms)
  ok  6 apps\web\test\audit\security-headers.spec.ts:45:3 › /o/any/settings/members sends anti-framing, nosniff and no framework banner (23ms)
  ok  7 apps\web\test\audit\security-headers.spec.ts:45:3 › /portal sends anti-framing, nosniff and no framework banner (19ms)
  ok  8 apps\web\test\audit\security-headers.spec.ts:58:1 › API responses do not send X-Powered-By and send nosniff (17ms)
  ok  9 apps\web\test\audit\security-headers.spec.ts:64:1 › Referrer-Policy no-referrer is sent as an HTTP header on token pages (64ms)
  ok 10 apps\web\test\audit\security-headers.spec.ts:72:1 › Swagger UI is not published through the web origin (29ms)
  ok 11 apps\web\test\audit\security-headers.spec.ts:91:3 › clickjacking › the login form cannot be rendered inside a cross-origin frame (3.3s)
  ok 12 apps\web\test\auth-form-security.spec.ts:37:3 › Sign in blocks native submission before hydration (390ms)
  ok 13 apps\web\test\auth-form-security.spec.ts:37:3 › Send reset link blocks native submission before hydration (360ms)
  ok 14 apps\web\test\auth-form-security.spec.ts:37:3 › Save new password blocks native submission before hydration (316ms)
  ok 15 apps\web\test\auth-form-security.spec.ts:73:3 › Invitation acceptance has no password form before hydration (183ms)
  ok 16 apps\web\test\auth-form-security.spec.ts:73:3 › Ownership transfer has no password form before hydration (178ms)
  ok 17 apps\web\test\auth-form-security.spec.ts:91:1 › unexpected credential parameters vanish without appearing on the page (344ms)
  ok 18 apps\web\test\auth-form-security.spec.ts:110:3 › auth query allowlist strips every unexpected parameter on /login (362ms)
  ok 19 apps\web\test\auth-form-security.spec.ts:110:3 › auth query allowlist strips every unexpected parameter on /reset-password (375ms)
  ok 20 apps\web\test\auth-form-security.spec.ts:110:3 › auth query allowlist strips every unexpected parameter on /verify-email (318ms)
  ok 21 apps\web\test\auth-form-security.spec.ts:110:3 › auth query allowlist strips every unexpected parameter on /forgot-password (296ms)
  ok 22 apps\web\test\auth-form-security.spec.ts:110:3 › auth query allowlist strips every unexpected parameter on /invite (351ms)
  ok 23 apps\web\test\auth-form-security.spec.ts:110:3 › auth query allowlist strips every unexpected parameter on /invite/synthetic-invitation-token (348ms)
  ok 24 apps\web\test\auth-form-security.spec.ts:119:1 › login retains only a valid reason and same-origin next path (707ms)
  ok 25 apps\web\test\auth-form-security.spec.ts:170:1 › reset by Enter sends the captured link token and shows completion (416ms)
  ok 26 apps\web\test\auth-form-security.spec.ts:191:1 › login by Enter submits credentials only in the POST body (368ms)
  ok 27 apps\web\test\auth-form-security.spec.ts:209:1 › forgot password by Enter submits the email only in the POST body (392ms)
  ok 28 apps\web\test\auth-form-security.spec.ts:228:3 › invitation by Enter keeps the token for an unregistered account (407ms)
  ok 29 apps\web\test\auth-form-security.spec.ts:228:3 › invitation by Enter keeps the token for an existing account (376ms)
  ok 30 apps\web\test\auth-form-security.spec.ts:297:1 › ownership transfer by Enter submits the current password only in the POST body (600ms)
  ok 31 apps\web\test\auth-form-security.spec.ts:319:1 › double-clicking Confirm transfer sends exactly one ownership transfer request (567ms)

  31 passed (16.2s)

$ pnpm exec playwright test apps/web/test/wf2-compose-smoke.spec.ts --workers=1
Running 1 test using 1 worker

(node:24616) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
(Use `node --trace-warnings ...` to show where the warning was created)
  ok 1 apps\web\test\wf2-compose-smoke.spec.ts:208:1 › WF-2 receptionist books and moves a series, then the doctor completes the visit (23.3s)

  1 passed (27.9s)

$ pnpm exec playwright test apps/web/test/wf3-compose-smoke.spec.ts --workers=1
Running 1 test using 1 worker

(node:3028) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
(Use `node --trace-warnings ...` to show where the warning was created)
WF-3 Synthea counts {"bundles":6,"resources":{"Patient":{"inserted":6,"alreadyPresent":0},"Encounter":{"inserted":362,"alreadyPresent":0},"Condition":{"inserted":207,"alreadyPresent":0},"AllergyIntolerance":{"inserted":9,"alreadyPresent":0},"MedicationRequest":{"inserted":194,"alreadyPresent":0},"Observation":{"inserted":2835,"alreadyPresent":0}},"skipped":{"CareTeam":18,"CarePlan":18,"DiagnosticReport":596,"DocumentReference":362,"Claim":556,"ExplanationOfBenefit":556,"Immunization":73,"Procedure":856,"Device":29,"SupplyDelivery":143,"ImagingStudy":20,"Medication":27,"MedicationAdministration":27,"Provenance":6},"failedBundles":[]}
WF-3 Synthea counts {"bundles":6,"resources":{"Patient":{"inserted":0,"alreadyPresent":6},"Encounter":{"inserted":0,"alreadyPresent":362},"Condition":{"inserted":0,"alreadyPresent":207},"AllergyIntolerance":{"inserted":0,"alreadyPresent":9},"MedicationRequest":{"inserted":0,"alreadyPresent":194},"Observation":{"inserted":0,"alreadyPresent":2835}},"skipped":{"CareTeam":18,"CarePlan":18,"DiagnosticReport":596,"DocumentReference":362,"Claim":556,"ExplanationOfBenefit":556,"Immunization":73,"Procedure":856,"Device":29,"SupplyDelivery":143,"ImagingStudy":20,"Medication":27,"MedicationAdministration":27,"Provenance":6},"failedBundles":[]}
  ok 1 apps\web\test\wf3-compose-smoke.spec.ts:142:1 › WF-3 doctors document and complete a visit, then the owner verifies chart access (16.9s)

  1 passed (21.2s)

$ pnpm exec playwright test apps/web/test/wf4-compose-smoke.spec.ts --workers=1
Running 1 test using 1 worker

(node:8812) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
(Use `node --trace-warnings ...` to show where the warning was created)
WF-4 booking, portal invite, login and waiting passed
WF-4 participant tokens, colleague denial, chart and bidirectional chat passed
WF-4 prescription and SOAP signed, call ended, visit completed and expired token refused
  ok 1 apps\web\test\wf4-compose-smoke.spec.ts:96:1 › WF-4 doctor and linked patient hold a private video visit with chat and complete it (17.3s)

  1 passed (21.7s)

$ pnpm exec playwright test apps/web/test/wf5-compose-smoke.spec.ts --workers=1
Running 1 test using 1 worker

(node:3996) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
(Use `node --trace-warnings ...` to show where the warning was created)
WF-5 catalogue, invoice issue and partial payment passed
WF-5 checkout, tampered and replayed webhooks, and webhook-only settlement passed
  ok 1 apps\web\test\wf5-compose-smoke.spec.ts:124:1 › WF-5 bill a visit, take a partial payment, and settle the rest through Stripe Checkout (10.1s)

  1 passed (14.0s)

$ pnpm exec playwright test apps/web/test/wf6-compose-smoke.spec.ts --workers=1
Running 1 test using 1 worker

(node:18588) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
(Use `node --trace-warnings ...` to show where the warning was created)
WF-6 registration, Mailpit verification, login and desk verification passed
WF-6 patient isolation, portal booking, cancellation and 24-hour refusal passed
WF-6 closed visit, released summary, confirmed diagnosis, signed prescription, released lab and SOAP exclusion passed
WF-6 fake checkout, signed webhook, payment history and 360 px axe checks passed
  ok 1 apps\web\test\wf6-compose-smoke.spec.ts:138:1 › WF-6 self-registration through settlement on a mobile portal (14.1s)

  1 passed (18.8s)

$ pnpm phi:log-scan <captured service log>
Log 1: 1069 lines, 0 matching lines
```
