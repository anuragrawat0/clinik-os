# M7 verification · 2026-12-22

Branch `m7-demo`, starting at `3c7c5c75f97c1b2b9bf51976312262e5ad0e3163`. All work is local and uncommitted. The temporary copy includes non-ignored untracked files. The audit report and three A46 suites were already untracked at the start. Only the listed A46 test changes apply. The audit report itself is untouched.

**Review fixes are complete: see [final fixes](#final-fixes--2026-12-23). The [fresh-clone gate](#fresh-clone-gate--2026-12-24) passed on `cd1c307965cbc53d7ef4698e2c2691d82b936599`.**

Provenance: every section above [Finish session](#finish-session--2026-12-22) records Astra's results, which were not rerun in the finish session. The finish session records only checks run there.

[Demo script](DEMO_SCRIPT.md) · [Read-only owner SQL for inactive charts](LOCAL_DEV_NOTES.md#inactive-chart-counts) · [Provider evidence and gate limits](adr/D70-demo-gate.md)

## Existing tests and probes

Final line numbers below. The new standalone M7 suites cover D67 races, legacy billing, D68, F05, F11, D69 and the log scanner. All old setups remain in place unless a query or interaction is named.

| File and line                                                                                                                                           | Before                                                                  | After                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/api/test/http/m6-review.e2e.spec.ts:1477,1490–1492` · R6-V3                                                                                       | Earlier cookie authenticated after takeover (200), new cookie unchecked | Keep claim 204, check old cookie 401 and claimant cookie 200 on `/auth/me`. Drop “current behaviour” from title. R6-V9 stays unchanged.                                          |
| `apps/web/test/unit/m6-review.spec.tsx:565–569` · R6-V10                                                                                                | Inactive message matched `/Contact the clinic/`                         | Exactly “This patient record is inactive.” and no match for `/Contact the clinic/`. Drop “current behaviour” from title. Retain the pending booking assertion.                   |
| `apps/api/test/http/m2-audit.e2e.spec.ts:606,641–644` · M2-R8                                                                                           | Reminder cancelled, original visit preserved                            | One future visit cancelled, reminder cancelled, one pending cancellation notice, existing chart unchanged. Compare the full serialized state.                                    |
| `apps/api/test/db/m4-m6-audit.int.spec.ts:209` · B1                                                                                                     | Three downs to populated 0010                                           | Four downs including 0014 to reach the same pin.                                                                                                                                 |
| `apps/api/test/db/m4-m6-audit.int.spec.ts:397–439` · B5                                                                                                 | 0013 installed a valid-marked key over a dangling link                  | Keep the faulty 0013 fixture. 0014 must fail with 23503 naming `appointments_service_code_fkey`, leave FORCE restored and roll back.                                             |
| `apps/api/test/http/m4-m6-audit.e2e.spec.ts:370` · C4                                                                                                   | Deactivation with open bill succeeded and video stayed startable        | 409 until paid, then cancellation, relink to survivor and start refused with 422.                                                                                                |
| `apps/api/test/http/m4-m6-audit.e2e.spec.ts:425` · C5                                                                                                   | Mid-visit deactivation succeeded                                        | 409. Reproduce the historical inactive state in the fixture to keep the original portal, visit and webhook checks.                                                               |
| `apps/api/test/http/m4-m6-audit.e2e.spec.ts:467,480` · C6                                                                                               | Own manual payment succeeded                                            | 403 self-action denial. Retain role-based audited reads.                                                                                                                         |
| `apps/api/test/http/m4-m6-audit.e2e.spec.ts:521,572` · C7                                                                                               | Doctor removal returned 204 during a joinable video visit               | 409 `DOCTOR_HAS_SCHEDULE` with access preserved.                                                                                                                                 |
| `apps/api/test/http/m4-m6-audit.e2e.spec.ts:705,712,866,875,881` · D1/D5                                                                                | Two invitation exceptions, dual-role send 201                           | No unhidden protected routes, dual-role send and revoke both 404.                                                                                                                |
| `apps/web/test/unit/m4-m6-audit.spec.tsx:67–69` · W3                                                                                                    | Four zoneless displays                                                  | Empty list with the same equality matcher.                                                                                                                                       |
| `apps/api/test/db/m5-billing.int.spec.ts:481,533`                                                                                                       | Existing rollback expected 0013 at head                                 | Pin past 0014 first. Add populated 0013 valid-link round trip with exact catalogue comparisons, both FORCE flags and link preserved.                                             |
| `apps/api/test/fixtures/rbac-matrix.ts:789`, `apps/api/test/helpers/express-routes.ts:4,80`, `apps/api/test/http/m2a-route-coverage.e2e.spec.ts:13,184` | No M4–M6 route rows or effective hide flag in collector                 | Add M4–M6 permission rows, resolve handler and controller metadata and check mounted routes and OpenAPI.                                                                         |
| `apps/api/test/http/m4-telehealth.e2e.spec.ts:144`                                                                                                      | Only audit caught removed creation guard                                | Add claimed room deletion case, require refusal without recreation.                                                                                                              |
| `apps/api/test/http/m5-stripe.e2e.spec.ts:351`, `apps/api/test/unit/m5-billing.spec.ts:409`                                                             | No live same-key lifecycle check or explicit method expectation         | Add sequential open, expired and completed replay checks (a concurrent test was added in the [final fixes](#final-fixes--2026-12-23)) and require card-only in provider matcher. |
| `apps/api/test/http/m6-portal.e2e.spec.ts:676,695`                                                                                                      | N4/N9/N10 in review only                                                | Add released labs during open visit and verified duplicate relinking to the recorded target only.                                                                                |
| `apps/web/test/unit/m2a-review.spec.tsx:715,748`, `apps/web/test/unit/m2a-workflows.spec.tsx:357,389`                                                   | No preview response                                                     | Supply empty cancellation previews. Retain payload, target exclusion and double-submit expectations.                                                                             |
| `apps/web/test/unit/m4-web.spec.tsx:28`                                                                                                                 | Browser teardown defaulted to 10 s                                      | Allow 60 s for shutdown, matching setup.                                                                                                                                         |
| `apps/web/test/unit/m5-web.spec.tsx:137,183,399,403,419`                                                                                                | Browser default zone, 09:10 UTC timeline                                | Supply Asia/Kolkata, emulate Los Angeles, use 23:30 UTC and assert 2 July at 05:00 in clinic time.                                                                               |
| `apps/web/test/unit/ui-accessibility-fixture.tsx:22,122`, `apps/web/test/unit/ui-accessibility.spec.tsx:937,1221`                                       | No clinic home, link or cancellation fixture checks                     | Add accessible clinic home, QR, copy and future-visit preview interactions.                                                                                                      |

## Owner browser checks

- Run the [six workflows](DEMO_SCRIPT.md) in independent browser profiles. Check stale slot conflicts, desk verification, signed-note immutability, access history and absence of SOAP in the portal. Check the separately scheduled 24-hour reminder in Mailpit. WF-2 smoke observes the series confirmation.
- As owner and admin, copy and scan the registration link. Confirm the same single clinic, branches and Register/Sign in destinations. A receptionist should not have the card. Verify the login hint.
- In a non-IST browser near midnight UTC, compare claim timeline, payment history and both record dates with the clinic date. Try removing a doctor during an otherwise unblocked video join window. Expect 409.
- Preview deactivation and duplicate marking on a spare synthetic chart. Check a blocked open item, later cancellation, rebooking guidance and one notice. Confirm staff self-actions are forbidden and audited. Pending invitation visibility after reload remains in BACKLOG.
- Owner manual Stripe test mode still requires a card payment, webhook settlement and resend without duplicate credit. Real Daily requires a card for joining. Check two participants, expiry, End, hosted deletion, ejection, participant renaming, recording and screen sharing. See D70 for exactly what the owner observed.
- M0–M6 await the owner’s actual PR #24 run URL and coverage. M7 CI is pending: owner adds the URL after the PR's CI run.

## Spot-reverts

Each isolated change ran in the temporary copy, failed the targeted test with exit 1 and was restored in a finally block. All eleven restorations were byte-exact. Both the pre-change and restored SHA-256 match the corresponding working file. Paths below are relative to `apps/api/`.

| Case         | File and observed failure                                                                                | SHA-256 before and after                                           | SHA-256 during mutation                                            |
| ------------ | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| D66-validate | `migrations/0014_m7_validate_service_code.up.sql` · VALIDATE alone skipped orphan · B5                   | `fce1094fc31333a0b6a7a8d96773a1f686d35c0c3fb5f05febb7a16c52d2d516` | `f144a13e5a7adfd097940f35d05f9cb75a636f8e2784ab7056c413177ecbcb82` |
| D66-one      | `migrations/0014_m7_validate_service_code.up.sql` · Lift FORCE only on child · valid row rejected        | `fce1094fc31333a0b6a7a8d96773a1f686d35c0c3fb5f05febb7a16c52d2d516` | `456c9697ab2cbb15dd94c3d82e776e384ec2cc7dcfb24b2fcba7b27578c65a76` |
| D67          | `src/modules/patients/patient.service.ts` · Remove future cancellation · M2-R8                           | `91d1067c02fe38bba42324aaeb435edc2bd8617c6b779e5731224df6a64f1584` | `7300c62e9e0debd2fdb9a549c9a7ff56020182cbfb582d486fdf69a18af6df1b` |
| D68          | `src/core/access/self-action.ts` · Skip self-action guard · own verification allowed                     | `a5478b4a96c7d9dcc270e66bad012710fa613f21dca99d6a08449d5d918d2b28` | `22a69cdb478dd3bc606dfcdef87cec0eec33ba120697684c5cd79dca357ed362` |
| F05          | `src/modules/scheduling/availability.service.ts` · Drop video grace · role removal returned 204          | `f541595e8bd58ce5451efcb70f7788df055859887cd904cef680763f412a6fe6` | `d3dc872ffc06dcee415158609fcd993dfb8a0460d32fc2f01083081818eb788f` |
| F02          | `src/modules/tenancy/organization.controller.ts` · Remove invitation hides · dual-role send returned 201 | `b4afad6a6d5b170883fa83c8226bafba9e196e7141033104ee14214452f1e4c3` | `fa1c8a61dbcebd41093a242e99f2d1b4d6933a1ec39572d2c028e3bade8c8b6c` |
| F08          | `src/modules/telehealth/telehealth.service.ts` · Remove creation claim · deleted room recreated          | `544bbffb44267bfe1084244535eabb5e841416d60dfd87fde04de6f262dc587b` | `ead7a874466c8a8539628b3ff775dd182f07f0775b8248f31366107bfce152ec` |
| R6-13        | `src/modules/tenancy/invitation.service.ts` · Keep prior sessions · old cookie still valid               | `a5b7b24e41f14b581aea1c3e6022a56bd45a41178c2f8bed82d2e7788b0b9c0c` | `d040ad9c8804bd738a1069de9d821e02faee349bfedf465234c74e8907f6d1b0` |
| card         | `src/modules/billing/stripe.ts` · Omit card restriction · provider matcher failed                        | `f4f2e167f2f3327dbd4a8e8fd5b1f2ab820852e341345818c7ff06d4fba6ab5d` | `f439f47ce978337b5eba0241c50e2bbd9ed8b3d7116e961a9ec83bc41e7f48ea` |
| expired      | `src/modules/billing/portal-billing.service.ts` · Reuse expired offer · old payment still pending        | `382daff54be12964fef86cc655e9439689d21af327e40eb4e891baa4864f02c3` | `545d2e586693c51dbb0bf8409e1f265c5d8c5e0c4ac1bc52fab4c760ee3be9b1` |
| demo         | `src/cli/demo-data.ts` · Skip prefix refusal · non-demo guard failed                                     | `3592893062512aee136f30c994fda4244487d274bd811dd7f1c3eb3db59c0175` | `ba06f56df8fe5eb6106aac3405eedd44115f81c60ce03b3da1862027451a71a8` |

## Browser stability and spot checks

Full web suite, ten consecutive runs of `pnpm --filter @clinik/web test`, exit 0 each. No Chromium skips. The M4 browser close hook allows 60 seconds.

```text
1 Test Files  25 passed (25) | Tests  220 passed (220) | Duration  68.99s
2 Test Files  25 passed (25) | Tests  220 passed (220) | Duration  67.40s
3 Test Files  25 passed (25) | Tests  220 passed (220) | Duration  70.52s
4 Test Files  25 passed (25) | Tests  220 passed (220) | Duration  69.94s
5 Test Files  25 passed (25) | Tests  220 passed (220) | Duration  78.80s
6 Test Files  25 passed (25) | Tests  220 passed (220) | Duration  81.68s
7 Test Files  25 passed (25) | Tests  220 passed (220) | Duration  78.41s
8 Test Files  25 passed (25) | Tests  220 passed (220) | Duration  78.13s
9 Test Files  25 passed (25) | Tests  220 passed (220) | Duration  72.54s
10 Test Files  25 passed (25) | Tests  220 passed (220) | Duration  77.01s
```

The valid-link 0014 test starts at populated 0013 with both FORCE flags present. It compares constraint definitions, validation state and FORCE after each up/down/up and retains the linked appointment. B5 checks rejection of a dangling row, the unchanged ledger head at 0013, restored FORCE and the prior key. Both targeted D66 mutations above fail independently.

## Build and generated files

`pnpm build` exited 0. After the build, `pnpm api:openapi` and `pnpm api:client` exited 0. The updated snapshots include the cancellation preview and time-zone fields. Regeneration repeated these SHA-256 values exactly.

```text
51EF0A69F5B7DA06A6E6911D64A5859BE0EA88D4854774E790BD6BAECCA5D2E9  apps/api/openapi/openapi.json
A28E4914119831682D9B29DB64D180F8576E1FB0321819F50DE74F9C33B4B7A6  apps/web/src/lib/api-client/schema.d.ts
pnpm audit --prod
No known vulnerabilities found
```

## Pre-commit gate · working copy

The copy included 580 tracked and untracked non-ignored files from the working tree, with no `.env.host`. Used `.env.example` with fakes, `pnpm install --frozen-lockfile` (exit 0), synthetic signatures and `docker compose -p clinik-smoke up --build -d` on fresh volumes. Set the local workflow environment switch required by WF-2 and WF-3. No GitHub run is implied.

An initial run passed WF-1 but two ownership-transfer assertions encountered a second status element on the new link card. The card now uses a polite live region. Neither existing browser assertion changed. Cleanup exited 0 and scanning the interrupted run including 381 service lines found zero matches. The rerun started again on fresh volumes. Selected output follows.

```text
WF-1 passed.
  31 passed (11.0s)
  ok 1 apps\web\test\wf2-compose-smoke.spec.ts:208:1 › WF-2 receptionist books and moves a series, then the doctor completes the visit (25.6s)
  1 passed (28.0s)
  ok 1 apps\web\test\wf3-compose-smoke.spec.ts:142:1 › WF-3 doctors document and complete a visit, then the owner verifies chart access (13.3s)
  1 passed (15.1s)
WF-4 booking, portal invite, login and waiting passed
WF-4 participant tokens, colleague denial, chart and bidirectional chat passed
WF-4 prescription and SOAP signed, call ended, visit completed and expired token refused
  ok 1 apps\web\test\wf4-compose-smoke.spec.ts:96:1 › WF-4 doctor and linked patient hold a private video visit with chat and complete it (14.1s)
  1 passed (15.9s)
WF-5 catalogue, invoice issue and partial payment passed
WF-5 checkout, tampered and replayed webhooks, and webhook-only settlement passed
  ok 1 apps\web\test\wf5-compose-smoke.spec.ts:124:1 › WF-5 bill a visit, take a partial payment, and settle the rest through Stripe Checkout (8.3s)
  1 passed (10.1s)
WF-6 registration, Mailpit verification, login and desk verification passed
WF-6 patient isolation, portal booking, cancellation and 24-hour refusal passed
WF-6 closed visit, released summary, confirmed diagnosis, signed prescription, released lab and SOAP exclusion passed
WF-6 fake checkout, signed webhook, payment history and 360 px axe checks passed
WF-6 no active profile and signed-in second clinic enrollment passed
  ok 1 apps\web\test\wf6-compose-smoke.spec.ts:138:1 › WF-6 self-registration through settlement on a mobile portal (13.5s)
  1 passed (15.3s)
```

WF-2 verifies a Mailpit series confirmation. A separately timed reminder remains on the browser checklist. WF-5 smoke uses a partial payment and online settlement. The insurance claim sequence is covered by API tests and the seeded walkthrough. No hosted provider was contacted.

## Finish session · 2026-12-22

Every result in this section was run in this session on the working tree, uncommitted. Nothing here reruns Astra's spot-reverts, ten web-suite runs or Compose gate.

**Pre-commit gate passed before the problems.ts fix. Final gate rerun pending after the review.** The only production change after the gate is [problems.ts](../apps/web/src/lib/api-client/problems.ts): `resourceData` no longer turns every 403 into `FORBIDDEN`. `checkResponse` keeps the API's code and falls back to `FORBIDDEN` when there is none. The 404 line is unchanged.

### Production bug found by a new test

A new Chromium test returned `403 SELF_ACTION_FORBIDDEN` from deactivation and the dialog showed "You don't have permission for this action." `resourceData` discarded the code for every 403. Patient verify, mark-duplicate and deactivate, invoice issue, void and manual payment, claim submit and record-payment, and prescription and SOAP signing all use it. The owner approved the fix.

| File                                      | SHA-256                                                            |
| ----------------------------------------- | ------------------------------------------------------------------ |
| `problems.ts` before the fix (WIP commit) | `447cd4915d849fc642fac7930a35d4f774e2fb280e652f19d3214246c627e45e` |
| `problems.ts` after the fix               | `577b799c8a12d26ab3b6ef6a176268ebd8d0b7eb2c7efbf25157bd1cbf2677ab` |

### Spot-revert

The old 403 line was restored, the mutated file hashed to the pre-fix value above, the tests ran and the fix was restored from a copy in an exit trap. The restored file hashed to `577b799c…` both times.

```text
× shows the SELF_ACTION_FORBIDDEN message for a 403 that names it
× shows the CSRF_REJECTED message for a 403 that names it
× M7 shows the self-action message when a manual payment on the own chart is refused
× M7 shows the self-action message when prescription signing is refused
× M7 keeps the deactivate dialog open and shows the message for 403 FORBIDDEN SELF_ACTION_FORBIDDEN
× M7 keeps the deactivate dialog open and shows the message for 403 FORBIDDEN CSRF_REJECTED
✓ M7 keeps the deactivate dialog open and shows the message for 409 CONFLICT PATIENT_HAS_OPEN_ITEMS
vitest exit: 1 (both runs)
```

The twelve "Page not found" cases pass with and without the fix.

### Authorized test change · D67 notice

`apps/api/test/db/m2d-notifications.int.spec.ts`. Setup, reminder-state checks, the unaffected-rows check and “no mail after draining the claimed reminder” are unchanged.

| Line                  | Before                                                                  | After                                                                                                                                                                                                                                                                                                                                                                                                 |
| --------------------- | ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 95–149                | —                                                                       | Helpers. `drainCancellationNotice` finds the single row added after the POST by id difference, because the setup already holds a pending `appointment.cancellation` for the same appointment. It checks template, related appointment, recipient, pending, then discovers and drains one job: one mail “Appointment cancelled”, row `sent` with `attempts` 0, then no further discovery, job or mail. |
| 366–395               | `discover()` 0 after the deactivation                                   | Drain one cancellation notice. The claimed reminder stays `cancelled`, `PATIENT_INACTIVE`, 0 attempts before and after.                                                                                                                                                                                                                                                                               |
| 399–495 (old 408–410) | Other reminder discovered and sent, subjects `['Appointment reminder']` | Drain one cancellation notice. Pending and claimed reminders stay cancelled. The other patient's reminder is sent once (`sent`, 0 attempts), subjects `['Appointment cancelled', 'Appointment reminder']`, then nothing is discovered or queued.                                                                                                                                                      |

A successful first send leaves `attempts` at 0: the worker counts only failures and reclaims. Astra's 0008 isolation was checked: only the harness changed to a container pinned at 0008, every assertion is byte-identical and the test still runs up, down and up. Targeted run: 14 of 14 passed. Before the change, three failed as D67 predicts.

### Web coverage

| Item                                                            | Test                                                                                                                                                             |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Portal home                                                     | Astra · ui-accessibility “links one clinic home…”                                                                                                                |
| Registration card roles, QR content, link                       | New · owner and admin see card, link and a QR whose paths equal a server render of the expected URL. Branch manager, doctor and receptionist see Page not found. |
| Copy                                                            | Astra · same clinic home test                                                                                                                                    |
| Login hint                                                      | New · ui-accessibility                                                                                                                                           |
| Deactivate and mark-duplicate dialogs listing visits            | Astra's deactivate preview, plus new two-visit deactivate and mark-duplicate tests in branch time with no request before confirmation                            |
| PATIENT_HAS_OPEN_ITEMS, SELF_ACTION_FORBIDDEN, CSRF_REJECTED    | New · rendered in the deactivate dialog, plus m7-web unit tests                                                                                                  |
| SELF_ACTION_FORBIDDEN on an invoice and on prescription signing | New · m5-web manual payment and ui-accessibility prescription signing                                                                                            |
| PATIENT_INACTIVE                                                | Astra's R6-V10 exact message, plus a new Today check-in refusal                                                                                                  |
| 403 FORBIDDEN and empty 403                                     | New · Page not found on patient search, verification queue, registration, patient profile, doctor list and doctor profile, plus m7-web unit tests                |
| F07 claim timeline                                              | Astra · m5-web                                                                                                                                                   |
| F07 payment history, prescription signed, lab date              | New · m5-web and m6-review in a Los Angeles browser at 23:30 UTC, expecting 2 July in Asia/Kolkata. The legacy visit heading is checked too.                     |

Responses follow the generated schema and the problem-details filter. The fixture gained `/settings` and `/login` routes. The m6-review `open` helper gained an optional browser time zone. No existing web expectation changed.

### Checks

```text
pnpm lint                     exit 0
pnpm typecheck                exit 0
pnpm boundary:check           no dependency violations found (389 modules, 1748 dependencies cruised)
pnpm build                    exit 0
pnpm api:openapi, api:client  exit 0, byte-identical to the values above
51ef0a69f5b7da06a6e6911d64a5859be0ea88d4854774e790bd6baecca5d2e9  apps/api/openapi/openapi.json
a28e4914119831682d9b29db64d180f8576e1fb0321819f50de74f9c33b4b7a6  apps/web/src/lib/api-client/schema.d.ts
git diff --check              clean
prettier --check              touched files pass
```

Repository-wide `format:check` also flags the ignored `.github/modernize/.runtime/agent-hooks/guardModernizeDelegation.mjs` and, before this session's formatting, `as-built/STATUS.md`.

### Full test run

One run with `VITEST_MAX_WORKERS=5`, 00:09:29–00:25:53 UTC, exit 0. The two final runs happen after the review.

```text
API  Test Files  94 passed (94) | Tests  1106 passed (1106) | Duration  812.11s
Web  Test Files  26 passed (26) | Tests  251 passed (251)   | Duration  166.54s
pnpm phi:log-scan  Log 1: 9831 lines, 0 matching lines
```

## Final fixes · 2026-12-23

Fixes from the [M7 review](audits/2026-12-22-m7-review.md), run on the uncommitted working tree above `09dded4`. The Compose gate was not rerun here.

### Owner decisions

- **F1 accepted.** Mark-duplicate and deactivate keep their RBAC scope and cancel future visits at every branch. [D67](adr/D67-inactive-charts.md) records this and what the preview shows. Showing the branch name is in [BACKLOG](BACKLOG.md).
- **F5 authorized.** The `m5-web.spec.tsx` time-zone change stands.

### Changes

| Finding    | Change                                                                                                                                                                                                                                                                       |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F2 races   | R7-A2 is now in `m7-guards`: booking, portal booking (new), issue, payment and encounter start against deactivation. Each has 10 unforced rounds plus one round forced in each order. No 500, and no inactive chart keeps an active visit, open encounter or issued invoice. |
| F2 denials | R7-B1 is now in `m7-guards`: 12 parallel denials, 10 rounds. The requests are identical, so there is no order to check.                                                                                                                                                      |
| F2 seed    | R7-G3 is now in `m7-demo`: a crash halfway, then 10 rounds of two concurrent runs plus one forced round for each order.                                                                                                                                                      |
| F2 Stripe  | The replay test at `m5-stripe.e2e.spec.ts:352` is sequential and unchanged. A new test at line 376 sends four parallel same-key retries after expiry, 10 rounds: one URL and one open payment each time.                                                                     |
| F3         | `phi-log-scan.mjs` decodes `%40` and `\u0040`, including repeated encoding, before matching addresses. The service allowlist also applies to encoded addresses.                                                                                                              |
| F4         | `OrganizationService.create` refuses `invoices` and `video-visits` with `422 ORG_SLUG_RESERVED`. The web shows "That clinic URL is reserved. Choose a different one." An existing clinic with such a slug can still be edited.                                               |

[races.ts](../apps/api/test/helpers/races.ts) forces an order by holding the contended lock from an outside session while both requests start.

### Existing-test changes

| File and line                             | Before                                                       | After                                                                                                                            |
| ----------------------------------------- | ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `m7-review.e2e.spec.ts:129` (old) · R7-A2 | 4 unforced rounds, encounter start could also return 409/200 | Moved to `m7-guards.e2e.spec.ts:208` with the rounds above. 409/200 is no longer accepted.                                       |
| `m7-review.e2e.spec.ts:305` (old) · R7-B1 | One round                                                    | Moved to `m7-guards.e2e.spec.ts:368`, 10 rounds.                                                                                 |
| `m7-review.e2e.spec.ts:567` (old) · R7-G3 | One concurrent round with the full Synthea set, 14 patients  | Moved to `m7-demo.e2e.spec.ts:113`. Concurrent rounds import the smallest bundle, 4 patients. The crash case keeps the full set. |
| `m7-review-phi.spec.ts:46–48` · R7-I2     | Both encoded lines exit 0                                    | Both exit 1                                                                                                                      |

All other test changes are additions.

### Spot-reverts

Each ran in a temporary copy with the whole named suite. Before, restored and working-tree hashes match.

| Case                  | File                      | SHA-256 before = after                                             | SHA-256 during                                                     | Caught by                                                                                        |
| --------------------- | ------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| D67 org lock          | `patient.service.ts`      | `91d1067c02fe38bba42324aaeb435edc2bd8617c6b779e5731224df6a64f1584` | `a4ecddeed1c4abbe0154253aaa1ffc4be7c42a0a4b1d867c2f8e18ce49913686` | `m7-guards`: encounter start returned 500/200. Booking and portal booking lost the forced order. |
| D68 second connection | `self-action.ts`          | `a5478b4a96c7d9dcc270e66bad012710fa613f21dca99d6a08449d5d918d2b28` | `70ae7d1afac4636e9125154047303d378e95944afffdc656da7f28cf75f0cedd` | `m7-guards`: parallel denials returned 503                                                       |
| Seed advisory lock    | `demo-data.ts`            | `3592893062512aee136f30c994fda4244487d274bd811dd7f1c3eb3db59c0175` | `f2e5951ba1c19a4b43b7baf00616b4e11cfaf860c0da88fe2b14998c5240c975` | `m7-demo`: the second run failed. Repeated after the fixture change.                             |
| F3                    | `phi-log-scan.mjs`        | `6b3e11174eabb7d659406b0515bf555ed24384058f070de59f0cf3af5040381d` | `d94fca4afa8de1ebceaf5f2b2c7493e52e22d178d2fb5cf8b673ba855e6a8ca6` | `m7-phi`: encoded address exited 0                                                               |
| F4                    | `organization.service.ts` | `bb90666ec70e95f8e0204f93b4e789f17e9ca62fdd63ce2a285aa8df3f671d97` | `34c8544279ea238c9deb5d4dba3712c04e2027cc1678e30df022e3bb87423859` | `m7-guards`: reserved slug returned 201                                                          |

### Checks

Lint, typecheck, boundaries, build, `git diff --check` and `pnpm audit --prod` exit 0. OpenAPI and client regeneration repeated these hashes. The only contract change is the documented 422 on clinic creation.

```text
f531468425880c9c60f1fe74f80a46493b4c16eb47d028ef253730fa01c8db55  apps/api/openapi/openapi.json
acb1d9d2818a52484fb9e50b4df6585da5600548bd0ee24c2d9d56c6c1256320  apps/web/src/lib/api-client/schema.d.ts
```

### Full test runs

`VITEST_MAX_WORKERS=5`. The source fingerprint covers every tracked and untracked file outside `docs/` and `as-built/`. It was `57205045cfefe4c2e851585d44857ccc7c345b4b23a856498e982c2180f6b711` before, between and after the runs.

```text
Run 1  00:06:48-00:21:42 UTC  exit 0  API 1142 passed (97 files)  Web 252 passed (26 files)
Run 2  00:21:43-00:31:31 UTC  exit 0  API 1142 passed (97 files)  Web 252 passed (26 files)
Log 1: 10280 lines, 0 matching lines
Log 2: 10280 lines, 0 matching lines
```

An earlier pair both exited 1, with 1,141 of 1,142 API tests passing and the web suite not reached. R7-G3 then imported the full Synthea set in every round. With five workers, the first run held the setup lock for longer than the 10 s statement timeout, so the waiting run was cancelled. Only the test fixture changed.

**Remaining limit.** The same can happen to two real `demo:setup` runs started together on a slow machine. The waiting run fails before it writes anything and can be repeated.

## Fresh-clone gate · 2026-12-24

**Passed on the second attempt, on commit `cd1c307965cbc53d7ef4698e2c2691d82b936599`.** Times are UTC on 2026-12-23.

| Attempt | Result                                                                        |
| ------- | ----------------------------------------------------------------------------- |
| 1       | Stopped at startup: Windows reserved port 5432, no workflow ran.              |
| 2       | Every step below passed on its first run, from a new clone and fresh volumes. |

Before attempt 2 the owner fixed the Windows port reservation. Ports 1025, 3000, 3001, 5432, 8025, 9000 and 9001 were checked and free, and `clinik-os` was stopped.

### Setup

- The clone came from the local repository. HEAD matched the owner's commit, and the clone was clean before and after.
- All 28 migration SQL files are LF, with 0 CR bytes.
- No `.env.host`. `.env` came from `.env.example` with fake Stripe and Daily and the synthetic webhook secret from `ci.yml`.
- The default subnet was held by the stopped `clinik-os` network, so the run used `COMPOSE_SUBNET=172.29.0.0/24` and `WEB_IP=172.29.0.10`.
- `GITHUB_ACTIONS=true` was set for the Playwright commands because WF-2 and WF-3 skip themselves without it. No GitHub run is implied. Skipped or flaky tests would have stopped the gate. There were none.
- The host install and build ran beside the image build. The image build could reuse Docker layers cached by attempt 1.

### Compose workflows

```text
pnpm install --frozen-lockfile && pnpm build   exit 0
docker compose up --build -d                   exit 0
Web, API via web, MinIO, worker                healthy; API port 3001 not published
Migration down, up and API recovery            exit 0
WF-1                                           passed
Browser auth-form and security-header specs    31 passed (22.2s)
WF-2                                           1 passed (30.0s)
WF-3                                           1 passed (33.7s)
WF-4                                           1 passed (26.0s)
WF-5                                           1 passed (19.6s)
WF-6                                           1 passed (30.1s)
```

The OpenAPI and client files were unchanged after the build.

### Security suites (roadmap §0.2)

Run in the clone with `VITEST_MAX_WORKERS=5` after the first stack was removed: 21:11:27–21:24:30, exit 0, **810 API tests in 59 files passed**, none failed or skipped. The selection is every file in `test/db` plus these files:

| Suite                               | Main files                                                                                                                                   |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Tenant isolation                    | `tenancy-slice2-review`, `auth`, `m2-audit`, `m2a-*`, `m2b-availability`, `m2c-appointments`, `m3b`, `m4-m6-audit`, `m6-portal`, `m6-review` |
| RBAC                                | `rbac`, `rbac-matrix-review`, `access-review`, `route-coverage`, `m2a-route-coverage`, `guards`, `m5-review`                                 |
| RLS                                 | `foundations`, `roles`, `m1a`, `schema-invariants`, `m3-audit.int`, `m4-m6-audit.int`                                                        |
| R1–R6, exclusion and composite keys | `m1a`, `m2c.int`, `m3a-emr.int`, `m3b.int`, `m5-billing.int`, `m5-review.int`                                                                |
| Worker W1–W4                        | `foundations`, `worker`, `m2d-notifications`, `m2d-review`, `job-handler-imports`                                                            |
| Clinical-read audit                 | `m3a-emr`, `m3a-review`, `m3b`, `m3b-review`, `m3-audit`, `m4-telehealth`, `m4-review`, `clinical-read-access`, `tenant-work`, `m7-guards`   |
| Webhook                             | `m5-stripe`, `m5-billing`, `m5-review`                                                                                                       |

### Demo setup

On recreated volumes, `demo:setup` exited 0 twice. The first run added 10 appointments and the second added 0. Row counts in all 37 public tables were identical after both runs.

The script's own check for running containers stopped it once before this step. Testcontainers' cleanup container was still up for about ten seconds after the suites. No stack or `demo:setup` had started, so nothing was repeated. The step ran once the container had exited.

### PHI scan and cleanup

```text
Stack 1  API, web, worker, PostgreSQL  1175 lines  0 matching lines
Stack 2  API, web, worker, PostgreSQL   276 lines  0 matching lines
Stack 1  every service                 1206 lines  0 matching lines
Stack 2  every service                  303 lines  0 matching lines
Security suites                       10314 lines  0 matching lines
```

The build, workflow and demo setup output also had 0 matches. `docker compose -p clinik-smoke down -v --rmi local` exited 0. No `clinik-smoke` containers, volumes, networks or images remain. `clinik-os` was not touched.
