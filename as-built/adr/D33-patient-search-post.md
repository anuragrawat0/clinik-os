# D33 — Patient search with POST

## Context

Staff search can include a patient name or date of birth. URLs can be retained in browser history and infrastructure logs.

## Decision

Staff search uses `POST /api/v1/orgs/:orgId/patients/search`. The request body carries the optional query, date of birth, verification and status filters, and paging controls. Search matches a trigram name or an exact MRN. The result is an organization-scoped cursor page. The existing CSRF guard applies to this POST and API responses use `Cache-Control: no-store`.

A registration conflict returns `409 POSSIBLE_DUPLICATE` with a structured `matches` field for authorized staff. Both the conflict and each GET possible-duplicates page contain up to ten matches and a `truncated` flag. Matches sort by the number of matching criteria in descending order, followed by patient ID in ascending order. The GET cursor continues that ordering. The problem detail stays generic. Audit entries use identifiers and field names, and request logging omits demographics.

## Supersedes

- ARCHITECTURE §6.2. Patient search uses POST with a JSON body. The staff backend also exposes the deactivate action and uses a policy ID for insurance policy updates.
- RBAC_MATRIX §3.3. This slice exposes staff routes. Portal actions remain in M6.

## Evidence

- [Patient HTTP routes](../../apps/api/src/modules/patients/patient.controller.ts)
- [Patient registry and log privacy tests](../../apps/api/test/http/m2a-patients.e2e.spec.ts)
