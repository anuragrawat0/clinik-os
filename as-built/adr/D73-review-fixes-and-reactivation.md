# D73 · Reactivating a patient, kept rows and ways out

Requested by the owner for M8, slice 3, on 2026-12-28. It amends [D67](D67-inactive-charts.md) and [D72](D72-chart-pages.md) and uses the reason codes of [D35](D35-reason-codes.md). There is no migration and no new package.

## Reactivate a patient

`POST /patients/:patientId/reactivate` takes no reason and makes an inactive chart active again. **Reactivate** on an inactive patient's profile asks first.

- **Who.** The roles that may deactivate, through the same `patient.deactivate` permission: organization owner and organization admin. Staff cannot reactivate their own linked chart ([D68](D68-staff-self-actions.md)). The attempt returns `403 SELF_ACTION_FORBIDDEN` and is audited.
- **When.** Only after an ordinary deactivation. The server reads the newest successful deactivation, duplicate or reactivation row for that chart in the audit trail. The row must be `patient.deactivated` with the reason `registered_in_error`, `patient_request` or `other`. The request cannot supply or change the reason.
- **Refused with `409 PATIENT_NOT_REACTIVATABLE`.** Duplicates, whichever way they were marked, deceased patients, and any chart whose reason is missing or unclear.
- **Refused with `409 PATIENT_STATE_CHANGED`.** A chart that is already active. The second of two simultaneous requests gets this answer.
- **Locks.** The organization, then the chart, as in deactivation and booking.
- **Audit.** One `patient.reactivated` row with the original reason code.

Cancelled visits, reminders and video rooms are not restored, and the dialog says so. Staff book again what is still needed. The patient's portal link was never removed, so portal access resumes with the active chart.

The reason comes from the audit trail because the patient row does not store one. The trail is append-only, and the disposition writes its row in the same transaction. A chart made inactive in any other way has no such row and stays inactive.

## Kept rows

When only a filter, date, tab or branch changes, the old rows stay on screen, dimmed, until the new ones arrive. This covers the calendar, Today, the dashboard, booking times, invoices, claims, services, doctors, weekly hours, free slots, the audit log, members, record access, patient search and the portal tabs.

- Dimmed rows are `inert`, so they cannot be clicked, focused or read by a screen reader. The area is marked busy and a status message says what is loading.
- Each list has a scope: the signed-in user, the clinic and, where it applies, the patient, doctor or portal profile. Rows never cross scopes. A new scope shows the skeleton.
- The first 401, 403 or 404 drops the rows, before any retry. Any other failed read shows its error without old rows.
- What is kept is the rendered rows of one mounted list. No query is cached for longer than before and nothing is written to browser storage. Reads that had `gcTime: 0` still do.
- If another person signs in from another tab, the page starts again and every other cached read is removed.

## Ways out

- **Confirm appointment** and **Mark duplicate** have a Cancel button. Every other dialog already had a visible way out. While a request runs, a dialog still cannot be closed.
- Video visits, Join video visit, My invoices and Payment status start with **Back to portal**. It is hidden from selecting Pay until the attempt fails, and on Payment status until the payment is confirmed, the page gives up or the invoice cannot be read. **My invoices** on Payment status follows the same rule.
- **Sign out** asks first in the staff menu, the portal and the account page. An ended session goes to sign-in without a question.

## Patient name in the portal

`GET /portal/profiles` returns `patientName` for each profile, from the active patient that is already linked to the signed-in user. The access checks are unchanged. The portal shows it under the clinic name and beside each clinic in **Choose a clinic**, so a person with several profiles can tell them apart. The name never goes into the tab title, the address, logs, audit metadata or browser storage, and it leaves the header at once on **Switch clinic**.

## Discounts on portal bills

A portal bill also returns `subtotalMinor` and `discountMinor`, as stored on the invoice. With a discount, the bill shows **Subtotal**, **Discount** (with a minus sign), **Total** and **Paid** as separate rows. Without one it shows only **Total** and **Paid**. This covers Overview, Bills, My invoices and Payment status, which share one bill card. The browser never works out an amount, and the payment history does not mention the discount.

No amount, payment or Stripe rule changed, and patients still get no staff name or note. A bill with a full discount cannot be issued (`INVOICE_TOTAL_ZERO`), so patients do not see one.

## Mail errors in the log

A failed email also logs `networkCode`, such as `ECONNREFUSED`, for account emails and reminders. Nodemailer replaces that code with its own, such as `ESOCKET`, which does not say what went wrong. Only codes on the shared allowlist are logged, never the message, address, recipient or token. The forgotten password page still gives the same answer for every email.

## Button colours

**Sign out?** and **Reactivate patient?** use the normal green button, because they destroy nothing. Other questions stay red.

## Wording

- A paid invoice says **Paid in full**. Any other invoice says **Amount due**.
- A lab result shows its value with the unit, and its label as a badge.
- Result entry warns when the number and reference range disagree with the chosen label. The warning never blocks saving and never chooses a label. "Critical" and "abnormal" fit any number outside the range and are questioned only inside it. With one side of the range missing, it warns only when the known side settles it.
- Record access says **Opened 17 times** and **Blocked 2 times**. The audit rows are unchanged.
