# D60 · Portal Stripe Checkout and webhooks

**Status:** Accepted, implemented in M5. Revised after the [M5 review](../audits/2026-12-15-m5-review.md). **Owner decisions:** M5 prompt and M5 review-fix prompt.

## Checkout

A linked patient pays the **full open balance** of an issued or partially paid invoice from the portal (`POST /portal/invoices/:id/checkout`). Partial online payments are out of scope. The request carries an `Idempotency-Key` (D23 covers booking and checkout only) and the balance the patient saw. A different balance returns `409 BALANCE_CHANGED` and the page refreshes.

1. A short tenant transaction checks the patient link, payability, the balance and the online limits, and replays a stored response for a repeated key.
2. The API calls Stripe **outside any database transaction**, so no pooled connection is held during a provider call. It first settles the invoice's earlier pending sessions (see below), then creates a session if none can be reused. The payment ID and the Stripe idempotency key are derived from the clinic, user, key, request hash and the number of earlier Stripe payments on the invoice. Concurrent retries agree on one session, and a key reused after its 24-hour expiry gets a new payment row and a new session.
3. A second tenant transaction locks the invoice, checks the balance again, inserts the `pending` payment with the session ID and stores the idempotent response. If another checkout or payment won in the meantime, the unused session is expired and the attempt starts again, up to three times.

### One open session per invoice

A second Pay reads each pending session's state from Stripe:

| Stripe state               | Result                                                                                           |
| -------------------------- | ------------------------------------------------------------------------------------------------ |
| Open, same balance         | The same session is returned.                                                                    |
| Open, different balance    | The session is expired at Stripe, its payment becomes `cancelled`, and a new session is created. |
| Expired or unknown         | Its payment becomes `cancelled` and a new session is created.                                    |
| Complete, webhook not here | `409 PAYMENT_CONFIRMING`. The patient is asked not to pay again.                                 |

Cancellations are audited as `payment.checkout_cancelled`. A repeated `Idempotency-Key` within 24 hours still replays its stored URL under D23, even if that session has since expired. Two paid sessions remain possible in principle, so the webhook still flags an overpayment.

### Online limits

The API refuses a balance below ₹0.50 or above ₹99,99,999.99 with `409 INVOICE_NOT_PAYABLE_ONLINE` and does not call Stripe. [Stripe's currency reference](https://docs.stripe.com/currencies) (read 2026-12-19) lists a 0.50 INR minimum and "9 digits for INR, for a maximum charge of 9,999,999.99 INR" under other payment methods. Cards allow up to 12 digits, with 9 for American Express in most currencies. Checkout can offer several methods, so the API uses the 9-digit limit. The M5 review expected 8 digits. Stripe's minimum also depends on the account's settlement currency, so an account that settles in another currency may refuse small INR amounts that pass this check. The patient then sees `PAYMENT_PROVIDER_UNAVAILABLE`.

Checkout is a hosted redirect. The web has no Stripe client-side JavaScript and no new CSP `frame-src`. It follows a returned URL only for `https://checkout.stripe.com` or the same-origin `/portal/invoices/` return path. The return page polls the invoice until the webhook settles it. **The redirect alone never marks anything paid.**

## Webhook

`POST /api/v1/webhooks/stripe` reads the raw body, uses no session and is exempt from CSRF.

- A missing or invalid signature, or a timestamp outside five minutes, returns `400`.
- A `livemode` event returns `400 STRIPE_LIVEMODE_REJECTED` and is audited once per event ID, however often Stripe retries. `clinic_app` cannot read audit rows without an organization, so the partial unique index `audit_webhook_rejection_once_uq` on `audit_logs` (migration 0013) enforces this.
- Events are deduplicated by event ID in `stripe_webhook_events` under `FOR UPDATE`; a replay returns `200` without changes. Unhandled event types are stored and acknowledged.
- `checkout.session.completed` is processed in `runInTenant` for the clinic named in the metadata. The session ID, payment reference, amount and `inr` currency must match the pending payment. If a session that Stripe reports paid fails one of these checks, the payment becomes `failed` with `needs_refund = true`, the invoice is unchanged, and the event is audited as `payment.webhook.rejected` and `payment.refund_due`. The API returns `200`, so Stripe stops retrying. A paid event for a `cancelled` payment is handled the same way.
- **`failed` is terminal.** A later event for the same session is audited as `payment_not_pending` and never settles the payment.
- If the session is unknown but the metadata invoice exists in that clinic, the API returns `503` so Stripe retries. This covers the event arriving before step 3 commits. An unknown clinic or invoice is acknowledged as `org_mismatch` and audited once per event ID.
- A completed session for an invoice voided in the meantime records the payment as succeeded with `failure_reason = refund_due` and `needs_refund = true`, is audited, and leaves the void invoice unchanged. Refunds are in the backlog.
- The stored payload is an allowlist: session ID, status, amount, currency, payment intent and our metadata IDs. Customer details, emails and the signature are never stored or logged.

Known limit: only `checkout.session.completed` is processed. A payment method that confirms later (`checkout.session.async_payment_succeeded`) would leave the payment `pending` and the invoice unpaid. Use immediate methods such as cards, or handle those events first. [Backlog](../BACKLOG.md)

## Permission

Portal invoice reads use `portal.billing.read` (patient, Own), added to the shared permission catalogue. It maps the patient rows of RBAC_MATRIX §3.5 (`invoice.read` Own, issued only, and `insurance_claim.read` Own, status) onto the `/portal` routes, whose guard requires a `portal.*` permission. Checkout uses the existing `billing.pay_online`. No role gains access beyond §3.5.

## Provider and configuration

`PaymentsProvider` has a real implementation, using the server-side `stripe` SDK pinned at **23.3.0**, and an in-memory fake. The real client sends only identifiers, the amount, an `inr` line and the idempotency key.

- `STRIPE_MODE=real`, production, or a configured secret key selects the real client. That client requires an `sk_test_` key and a `whsec_` webhook secret.
- A publishable key must start with `pk_test_`.
- The fake is refused in production.
- Startup errors name the fields only, never their values.
- Tests and CI never call Stripe. They use the fake and sign payloads locally with a synthetic secret.

[Webhook service](../../apps/api/src/modules/billing/webhook.service.ts) · [Provider](../../apps/api/src/modules/billing/stripe.ts) · [Portal checkout](../../apps/api/src/modules/billing/portal-billing.service.ts) · [Local setup](../LOCAL_DEV_NOTES.md#stripe-test-mode)

## Amendment · 2026-12-19

The review revision settled earlier pending sessions before opening another Checkout, enforced INR limits and handled webhook races and rejected paid events. Cancellation, refund flags and live-event rejection audits preserve the decision without saving customer payloads.

## Amendment · 2026-12-22

Checkout now requests cards only through the installed SDK's `allowed_payment_method_types`. Keep delayed methods disabled until asynchronous settlement is implemented.

A matching key no longer returns a stored URL blindly. Check the link and balance again and retrieve session state outside the transaction (D31). Reuse the live open URL for the same balance. Cancel the expired payment and return a fresh session, reusing a concurrent winner. A completed session awaiting its webhook yields `409 PAYMENT_CONFIRMING`. The webhook remains the settlement authority.
