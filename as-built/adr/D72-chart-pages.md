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

## Docker

`database/seed` is in `.dockerignore`. The final images copy only `/out/api` and `/out/web`, and neither build step reads the folder. The seed commands run from the repository checkout.
