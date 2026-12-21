# D57 · Patient video portal

M4 brings forward patient invitation acceptance from M6. Staff with the patient verification grant can invite an active, verified patient using the email on the profile. Acceptance checks the current inviter, expiration, revocation, tenant and patient email under the organization lock. It creates a user or rotates the matching user's session, links the profile transactionally and records acceptance. Patient users sign in through the existing identity endpoints.

Portal authorization discovers links using the signed-in user's transaction-local context. Each room, token and chat request then rechecks the link to the specific active, verified patient in the selected clinic. The portal lists upcoming and live video visits and provides the waiting screen, device check, room and chat. Self-registration, booking, clinical record release and payment access remain in M6.

A staff account may also hold a verified patient link in the same clinic. The portal authorizes access through that link and ignores the account's staff roles. Staff endpoints use staff role and assignment checks independently of the patient link.

[Invitation service](../../apps/api/src/modules/tenancy/invitation.service.ts) · [Portal routes](../../apps/api/src/modules/telehealth/telehealth.controller.ts)

## Amendment · 2026-12-22

Portal authorization continues to ignore staff roles. On staff routes, [D68](D68-staff-self-actions.md) requires checking whether the target is the actor's own linked patient before the listed clinical, verification and financial actions. Staff reads keep existing role and audit rules.
