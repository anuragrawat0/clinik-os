# D37 — Availability and slot expansion

## Decision

Weekly rules represent minutes after midnight in the branch's time zone. Rule dates are inclusive and branch-local. `PUT /doctors/:doctorId/availability-rules` keeps completed history, closes earlier rules still in effect at the cutover, deletes rules starting on or after the cutover, and writes the replacement in the same transaction. The database exclusion constraint rejects overlapping weekday, time, and date ranges for the same doctor across branches.

The earliest allowed `effectiveFrom` is today in the branch's time zone. An earlier date returns HTTP `422 EFFECTIVE_DATE_IN_PAST`. A successful replacement returns HTTP `204 No Content`.

The API uses Luxon to resolve each nominal start time. A nonexistent local start is skipped. During a repeated hour, it uses the first occurrence by UTC instant once. Each end is the start plus the slot length in elapsed minutes and must fit within the rule's resolved end. A nonexistent rule end moves forward by the offset change. An ambiguous rule end uses its first occurrence.

Extra hours generate both visit modes on the doctor's default interval, measured from the start of the exception. An unavailable exception or busy interval removes any slot it overlaps. The engine excludes starts at or before the request clock, applies the visit-mode filter, and merges modes for equal start and end instants. Results sort by start and end. The requested window contains complete slots and can span up to 31 elapsed days.

The engine accepts `busyIntervals`. M2b supplies an empty list. M2c will supply booked appointment intervals.

## Evidence

- [Slot engine](../../apps/api/src/modules/scheduling/slot-engine.ts)
- [Kolkata and DST cases](../../apps/api/test/unit/slot-engine.spec.ts)
- [Scheduling HTTP tests](../../apps/api/test/http/m2b-availability.e2e.spec.ts)
