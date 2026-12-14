# D46 · Clinical-read audit

Implements ARCHITECTURE §5 D2 with the patient link defined in [D44](D44-audit-patient-link.md).

For an allowed EMR GET or HEAD, the interceptor records `clinical.read` in the request's tenant transaction with the actor, the actor's roles, the patient ID and the request ID. It releases the response only after the audit write succeeds. Metadata contains exactly `resource`, `resourceId` and `actorRoles`.

For an EMR read refused with 403, the denial hook records `clinical.read.denied` with outcome `denied` and the same metadata fields. The patient ID comes from a tenant-scoped lookup and is null when the patient is unknown. The resource ID identifies the requested route target when it is a valid UUID. The hook opens its audit transaction after the request transaction rolls back and releases its connection, following [D31](D31-single-connection-and-timeouts.md). If writing the denial fails, the request returns 503.

`access.canReadClinicalRecord(actor, patient)` is the D2 policy check for every staff clinical read. A doctor assignment grants organization-wide access. The owner and admin access panel filters by patient and allows switching between `clinical.read` and `clinical.read.denied`. Its timestamps use the labeled organization time zone.

- [Read scope and denial audit](../../apps/api/src/core/access/clinical-read-access.ts)
- [Interceptor](../../apps/api/src/core/access/clinical-read.interceptor.ts)
- [Route enumeration and fail-closed tests](../../apps/api/test/http/m3a-emr.e2e.spec.ts)

## Amendment · 2026-12-14

Staff chart and encounter routes use `clinical.read`. The staff visit-summary GET uses `clinical.released.read` for the `visit_summary.read` permission in RBAC_MATRIX §3.4. [Staff route](../../apps/api/src/modules/emr/lab.controller.ts#L229)
