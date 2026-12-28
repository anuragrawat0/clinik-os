# D72 · Chart pages and the tenant access query

Requested by the owner to close M3-F07. It bounds the chart approved in [D59](D59-in-call-chart.md) and keeps the audit rules of [D46](D46-clinical-read-audit.md).

## Chart limits

- `GET /patients/:id/chart` and `GET /video-sessions/:id/chart` return the latest 20 lab results and the latest 20 visits. `labsNextCursor` and `timelineNextCursor` are null when nothing older exists.
- Allergies, problems and active medications are never limited. A doctor could miss one that sits on a later page.
- Vitals are the latest valid row for each code, chosen in SQL. The API no longer reads every vital to find them.

## Older pages

| Route                                       | Permission           | Extra check                                |
| ------------------------------------------- | -------------------- | ------------------------------------------ |
| `GET /patients/:id/chart/lab-results`       | `clinical.read`      | Patient belongs to the clinic              |
| `GET /patients/:id/chart/visits`            | `clinical.read`      | Patient belongs to the clinic              |
| `GET /video-sessions/:id/chart/lab-results` | `telehealth.consult` | The session's own doctor, as for the chart |
| `GET /video-sessions/:id/chart/visits`      | `telehealth.consult` | The session's own doctor, as for the chart |

- Each page holds up to 20 records and writes one `clinical.read` row with resource `chart`, in the request's transaction. The metadata is the same as for the chart.
- The order is unchanged: labs by time taken, then time recorded, then ID, and visits by start time, then ID. The cursor holds those values to the microsecond, so records with equal times are neither repeated nor skipped.
- A cursor is only a position. The clinic, patient and permission are checked again on every page. A malformed cursor returns `400 INVALID_CURSOR` and is not audited, because nothing was read.
- The existing indexes on patient and time serve these queries. There is no migration.

## Screens

The chart page and the video side panel say how many records are shown and whether older ones exist. **Show older results** and **Show older visits** read one page each. Nothing is read ahead, because every page is an audited read. If a refreshed chart ends at a different record, the older pages start again from there.

The patient's name stands beside the MRN on the visit workspace, the patient chart and the video side panel. The owner approved this change to the MRN-only header in [D71](D71-ui-redesign.md). `patientName` is returned only by the chart and visit reads, which are permission-checked and audited. It is never put in the tab title, URL, logs, audit metadata or browser storage. A long name wraps.

**End call** sits in the title row of the Video call card, which stays in view beside the side panel from 1024 px. The row keeps its height and the End call error appears below the video, so the Daily frame does not move, remount or reload. The permission, wording and conditions are unchanged.

## Tenant access query

`TenantGuard` reads the membership, the active clinic and the roles in one query under the same RLS context as before. A missing membership and an inactive clinic both still return 404. Nothing is cached, so removing a member or a role takes effect on the next request.

## Measured

Largest seeded chart (1,057 lab results, 109 visits, 91 problems, 13 medications), through HTTP against a local test database, median of 10.

|                                             | Before        | After        |
| ------------------------------------------- | ------------- | ------------ |
| Response size                               | 566,995 bytes | 53,029 bytes |
| Time                                        | 147 ms        | 95 ms        |
| Statements per chart read                   | 20            | 19           |
| Statements per simple GET (`GET /branches`) | 12            | 10           |

The statement counts include the session check, `BEGIN` and `COMMIT`.

## Docker and CI

`database/seed` is in `.dockerignore`. The final images copy only `/out/api` and `/out/web`, and neither build step reads the folder. The seed commands run from the repository checkout.

Mailpit is pinned to v1.34.0 by version and digest.

On a pull request, CI runs `scripts/check-migrations.mjs` against the base commit. It fails if a migration in the base commit was edited, deleted, renamed or given another file mode. New migrations must be complete up and down pairs. The check runs from the pull request's own copy of the script, so a reviewer must still look at changes to the script or the workflow.

`pnpm typecheck:test` checks every API and web test file and runs in CI. `m1-ui.spec.ts` is an API test that imports web code, so the web check covers it. Otherwise Next's global types would apply to every API test.

## Amendment · 2026-12-28

These points replace the matching statements above. See [D73](D73-review-fixes-and-reactivation.md) for the rest of that slice.

- **Older pages.** Every successful chart refresh drops the older lab results and visits, on the chart page and in the video side panel, even when the refreshed chart ends at the same record. The doctor asks for them again, so each read is audited. A failed refresh leaves them in place.
- **End call error.** From 1024 px the message sits in the title row, between the title and **End call**, where the sticky card always shows it. The row keeps its height, so a message of several lines covers the top of the video instead of moving it. On smaller screens it stays below the video.
- **Migration check.** CI also runs it on pushes to master, against the commit that master had before the push. If that hash is all zeros, it compares with the parent commit. New migration files must sit directly in the migrations folder with a valid name and a number above the latest one. Only one new up and down pair can use a number. Gaps are fine.
