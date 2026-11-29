# D32 — Time zone input and storage

## Context

Organization and branch time zones are stored as text. Different Intl implementations can return legacy spellings for the same regional time zone, including `Asia/Calcutta` for `Asia/Kolkata`.

## Decision

Inputs must be UTC, case-insensitively, or contain a slash. Resolve the input with `new Intl.DateTimeFormat('en', { timeZone }).resolvedOptions().timeZone` and apply the shared legacy alias map. Accept the result if it is `UTC` or matches `^[A-Z][A-Za-z_]+(/[A-Za-z0-9_+-]+)+$` and does not start with `Etc/`. Organization and branch creation and time zone updates store that result. Unsupported time-zone strings reaching this validation return `422 INVALID_TIMEZONE`.

The accepted `Etc/` inputs are aliases that resolve or map to UTC, including `Etc/UTC` and `Etc/GMT`. Fixed offsets, other `Etc/` results and standalone abbreviations such as `GMT`, `EST` and `EST5EDT` are rejected. The dropdown filters the canonical Intl options using the same result rule, includes UTC and deduplicates the list.

## Consequences

`asia/kolkata` is stored as `Asia/Kolkata` and `Etc/UTC` as `UTC`. Existing rows keep their stored zone on reads and unrelated updates. The form preserves a supported legacy selection and requires an explicit selection if its stored value is unsupported.

## Supersedes

- ARCHITECTURE §6.2, Organization administration. Specifies the accepted inputs and stored values for organization and branch time-zone fields.
- DATABASE_DESIGN §4.1, Organizations and branches. Clarifies the meaning of the text time-zone columns.

## Evidence

- [time-zone.ts:1](../../packages/shared/src/time-zone.ts#L1) defines the aliases and validation. [tenancy.dto.ts:21](../../apps/api/src/modules/tenancy/tenancy.dto.ts#L21) maps validation failures to the HTTP problem code. [organization.service.ts:85](../../apps/api/src/modules/tenancy/organization.service.ts#L85) and [organization.service.ts:148](../../apps/api/src/modules/tenancy/organization.service.ts#L148) apply normalization to writes. [ui.tsx:45](../../apps/web/src/features/m1/ui.tsx#L45) renders the options.
- [tenancy-slice2-review.e2e.spec.ts:1035](../../apps/api/test/http/tenancy-slice2-review.e2e.spec.ts#L1035) — “validates and canonicalizes %s for organizations and branches”. [m1-ui.spec.ts:64](../../apps/api/test/unit/m1-ui.spec.ts#L64) — “rejects %s as an unsupported time zone”. [m1-post-audit-review.e2e.spec.ts:461](../../apps/api/test/http/m1-post-audit-review.e2e.spec.ts#L461) — “reads back, keeps on an unrelated PATCH, and canonicalizes on a timezone PATCH”.
