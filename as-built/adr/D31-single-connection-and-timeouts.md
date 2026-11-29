# D31 — Single connection and database timeouts

## Context

The M1 audit found that ownership-transfer denial processing could hold the tenant transaction open while waiting for a second pool connection. Under concurrent requests the pool could fill with transactions waiting for each other to release a connection. See [M1 audit B-1](../audits/2026-11-28-m1-audit.md#blocker).

## Decision

Request work uses the caller's transaction for database operations inside that transaction. A request must release that connection before borrowing another one. The session guard can complete a separate session transaction before tenant resolution begins. Mail delivery runs outside the database transaction.

The tenant guard opens the transaction and the interceptor awaits its completion. `afterCommit` and `afterRollback` run after the transaction ends and the pool client has been released. All hooks for the outcome run in registration order and are awaited. The first hook failure is propagated after the remaining hooks run. Later failures log only their error class with a fixed message. If the rollback hooks succeed, the interceptor propagates the original transaction error.

| Runtime setting                        | Default | Environment variable         |
| -------------------------------------- | ------- | ---------------------------- |
| Connection acquire timeout             | 5 s     | `DB_POOL_ACQUIRE_TIMEOUT_MS` |
| PostgreSQL statement timeout           | 10 s    | `DB_STATEMENT_TIMEOUT_MS`    |
| PostgreSQL idle-in-transaction timeout | 15 s    | `DB_IDLE_IN_TX_TIMEOUT_MS`   |

The pool settings apply to runtime `clinic_app` and `clinic_worker` connections. The migrator has a separate pool with a 3 s connection timeout. It does not set either PostgreSQL session timeout. Recognized pool acquire timeouts reaching the HTTP problem filter return `503 SERVICE_UNAVAILABLE`.

## Consequences

Ownership-transfer denial audit and threshold-triggered session revocation can each use a short transaction after rollback. The response waits for these writes. A database or audit failure returns `503`. If logout already revoked the session, a completed revoke call returning false still leads to `401`. Runtime timeouts bound database waits and the problem filter logs diagnostic fields without logging the failure message or request body.

## Supersedes

- ARCHITECTURE §3.3–3.4, Communication rules and Request pipeline. Clarifies what can run after transaction completion and the meaning of one connection at a time.
- DATABASE_DESIGN §11.1, Tenant context. The tenant transaction remains the scope of transaction-local settings and completes before hooks run.

## Evidence

- [session.guard.ts:23](../../apps/api/src/core/auth/session.guard.ts#L23), [access.module.ts:44](../../apps/api/src/core/access/access.module.ts#L44), [transaction-context.ts:37](../../apps/api/src/core/db/transaction-context.ts#L37), and [request-transaction.ts:45](../../apps/api/src/core/tenancy-context/request-transaction.ts#L45). Post-commit invitation delivery is registered in [organization.controller.ts:222](../../apps/api/src/modules/tenancy/organization.controller.ts#L222).
- [config.ts:4](../../apps/api/src/core/config/config.ts#L4), [database.module.ts:23](../../apps/api/src/core/db/database.module.ts#L23), [migrate.ts:120](../../apps/api/src/core/db/migrate.ts#L120), and [problem-details.filter.ts:34](../../apps/api/src/core/errors/problem-details.filter.ts#L34).
- [member.service.ts:253](../../apps/api/src/modules/tenancy/member.service.ts#L253) registers denial work. [member.service.ts:345](../../apps/api/src/modules/tenancy/member.service.ts#L345) writes the audit and performs revocation.
- [tenant-work.spec.ts:87](../../apps/api/test/unit/tenant-work.spec.ts#L87) — “runs all %s hooks, rethrows the first failure and logs only the later error class”. [m1-post-audit-review.e2e.spec.ts:312](../../apps/api/test/http/m1-post-audit-review.e2e.spec.ts#L312) — “releases every connection when a rollback hook throws”. [m1-post-audit-review.e2e.spec.ts:339](../../apps/api/test/http/m1-post-audit-review.e2e.spec.ts#L339) — “applies the timeouts to clinic_app and clinic_worker but not the migrator role”. [m1-post-audit-review.e2e.spec.ts:391](../../apps/api/test/http/m1-post-audit-review.e2e.spec.ts#L391) — “answers 503 with a diagnosable log line and no PHI when the pool cannot be acquired”.
