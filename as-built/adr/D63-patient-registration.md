# D63 · Patient self-registration

Accepted for M6 by the owner.

A clinic publishes its active branches and bookable doctors. Registration creates a pending user, a pending clinic patient and one patient account link in a tenant transaction. The M1 issuer writes a single-use email verification token in that transaction. Mail delivery starts after commit. The existing verification endpoint consumes the token before the linked pending user can become active. Staff verification of the patient is a separate step. A patient can book after email verification. R5 still prevents starting the encounter before staff verification.

## Owner amendment · 2026-12-21

Apply M1 limits separately by IP and normalized email. A throttled request returns 429 with a positive Retry-After in seconds. On every accepted path, perform password hashing, defer the appropriate email until after commit and hold the response for at least 250 ms measured from registration service entry. This reduces the time difference between paths without holding a database connection during the delay. See [D64](D64-duplicate-handling.md).

- **Unverified registration.** A repeat for a pending, never-verified login replaces its password and account display name. Issue one fresh single-use verification token and invalidate earlier ones. Preserve the existing chart, demographics and link. The page offers a fresh registration after a missing or expired email.
- **Verified or disabled login.** Registration sends sign-in/reset guidance without changing credentials. To add another clinic, the verified user signs in and submits the same address without a password. A new pending profile belongs only to that clinic.
- **Invitations.** Accepting a valid staff or patient invitation establishes mailbox control over a pending, never-verified login. In one transaction, replace credentials, mark the email verified, remove that login's prior unverified links, grant only the invited role or chart, consume prior verification tokens and audit `invitation.registration_claimed`. Token rows lock before the user, matching email redemption. A verified login needs its own session. Disabled logins cannot be claimed.
- **Pending booking limit (R6-07).** Until desk verification, a patient can book through the portal only when fewer than three appointments are upcoming at that clinic. Use the portal upcoming predicate, including checked-in and ongoing visits whose end is in the future. Count across channels under the organization lock, after replay detection. Staff can book, move or schedule a series without this limit. A portal request at or above the limit returns 422 `PENDING_BOOKING_LIMIT`. Cancellation releases capacity and desk verification removes the limit.
- **Released results (R6-08).** For desk-verified patients, D5 makes a released laboratory result and its available report visible even during an open encounter, unless entered in error. Visits remain closed-only. Encounter-linked diagnoses and prescriptions retain the closed-visit rule in addition to confirmation or signature and eligible status. Standalone records do not need an encounter.

## Amendment · 2026-12-22

On invitation takeover, revoke the claimed login's earlier sessions using the existing session service in the claim transaction before creating the new session. The old cookie must get 401 from `/auth/me` and the claimant's cookie must get 200.
