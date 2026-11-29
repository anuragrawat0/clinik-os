# D29a — Member removal and invitations

## Context

D29 suspends an organization membership and deletes that organization's role assignments. Session cookies are user-wide and outstanding invitation links can outlive their inviter's current grant authority.

## Decision

Member removal revokes all live sessions for the user, affecting access across organizations. In the same transaction, it revokes the removed user's pending invitations in the organization where the removal happened. Each affected invitation gets an `invitation.revoked` audit row with reason `inviter_removed`, alongside the `member.removed` event. Pending invitations are unaccepted, unrevoked and unexpired.

Invitation acceptance rechecks the inviter under the organization lock. For ordinary staff invitations the inviter must be an active user with an active membership and the current ability to grant the invited role at the invited scope. For owner invitations the inviter must be an active platform administrator and is exempt from the organization membership and role check. An invalid grant returns the generic `404 NOT_FOUND`.

## Consequences

Removal ends the user's existing sessions even for other memberships. It revokes their pending links in the affected organization. A role change can make an outstanding invitation unredeemable without marking it revoked. The accept-time check applies even when preview still returns the invitation. A later valid invitation can reactivate a suspended membership.

## Supersedes

- ARCHITECTURE §11.1 D29. Clarifies the scope of session revocation and adds pending-invitation revocation.
- ARCHITECTURE §11.1 D26 and §6.2, Auth & identity. Adds the inviter eligibility check to acceptance.
- ARCHITECTURE §7, Sessions. Clarifies the impact of member removal across organizations.

## Evidence

- [member.service.ts:197](../../apps/api/src/modules/tenancy/member.service.ts#L197) performs removal and invitation auditing. [session.service.ts:226](../../apps/api/src/modules/identity/core/session.service.ts#L226) applies the user-wide session update. [invitation.service.ts:369](../../apps/api/src/modules/tenancy/invitation.service.ts#L369) implements preview and [invitation.service.ts:388](../../apps/api/src/modules/tenancy/invitation.service.ts#L388) implements the acceptance check. [invitation.service.ts:497](../../apps/api/src/modules/tenancy/invitation.service.ts#L497) reactivates a suspended membership.
- [auth.e2e.spec.ts:1437](../../apps/api/test/http/auth.e2e.spec.ts#L1437) — “suspends a removed member, revokes all sessions and reactivates only the new role”. [tenancy-slice2-review.e2e.spec.ts:1074](../../apps/api/test/http/tenancy-slice2-review.e2e.spec.ts#L1074) — “rejects the invitation after the inviter loses grant authority”. [tenancy-slice2-review.e2e.spec.ts:1091](../../apps/api/test/http/tenancy-slice2-review.e2e.spec.ts#L1091) — “revokes and audits pending invitations when the inviter is removed”.
