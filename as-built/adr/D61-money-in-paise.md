# D61 · Money in integer paise, INR only

**Status:** Accepted, implemented in M5. Revised after the [M5 review](../audits/2026-12-15-m5-review.md). **Owner decisions:** M5 prompt and M5 review-fix prompt.

All amounts are `bigint` columns ending in `_minor`, holding paise, and are handled as safe integers in TypeScript. INR is the only currency: invoices store `currency = 'INR'` under a CHECK, and Stripe sessions use `inr`. There is no tax or GST (D11r).

Shared rules in `@clinik/shared` compute:

- line total = quantity × unit price;
- subtotal = the sum of the lines;
- total = subtotal − discount, where the discount cannot exceed the subtotal;
- balance = max(total − paid, 0);
- overpayment = max(paid − total, 0).

The API, the database CHECKs and the invoice builder's live totals use the same functions. The builder parses typed rupees into paise without floating point. Display uses Indian digit grouping (`₹1,00,000.00`). Overpayment is derived from paid and total, not stored.

## Insurance payments

An insurer may pay more than it approved. The payment is recorded in full, the claim reports the excess as `overpaidMinor` (derived from the payment and the approval), and `claim.overpayment` is audited. This is separate from an invoice overpayment, which is flagged when paid exceeds the total.

An insurance payment must pay the invoice its claim was made for. Migration 0013 replaces the DATABASE_DESIGN §8 key `(organization_id, insurance_claim_id)` with `payments_claim_invoice_fkey` on `(organization_id, insurance_claim_id, invoice_id)`, backed by `UNIQUE (organization_id, id, invoice_id)` on `insurance_claims`.

## R4 trigger change

DATABASE_DESIGN §10 reads the parent invoice's status in `invoice_items_guard` without a lock. Migration 0013 reads it `FOR SHARE`. Without the lock, an item write could check a draft while another transaction issues it, and change a frozen invoice. Issuing and editing items now wait for each other. The rule itself is unchanged, and there is no new trigger (D21).

## Numbers

Invoice and claim numbers are padded to six digits and keep every digit above 999,999 (`INV-1000000`). Sequences stay plain, with gaps allowed (D20).

[Money rules](../../packages/shared/src/money.ts) · [Migration 0013](../../apps/api/migrations/0013_m5_billing.up.sql)

## Amendment · 2026-12-19

The review revision documented insurer overpayment, the composite claim-to-invoice payment key and the R4 parent lock that serializes editing with issue. Numbers keep every digit beyond six.
