# D67 · Inactive charts and open items

Accepted by the owner for M7 on 2026-12-22.

Before deactivation or duplicate marking, staff see the future scheduled and confirmed visits to cancel and a reminder to rebook on the surviving chart. The preview is advisory. The write locks the organization and patient, then rechecks the chart inside the transaction. Booking and invoice issue serialize with that decision.

A checked-in or in-progress visit, open encounter, issued invoice or partially paid invoice blocks either operation with `409 PATIENT_HAS_OPEN_ITEMS`. Staff must resolve the work first. Otherwise mark the chart inactive, cancel pending reminders with `PATIENT_INACTIVE` and cancel each future scheduled or confirmed visit through scheduling. The D41 notice is transactional and D55 room cleanup runs after commit. Nothing transfers. Staff rebook explicitly if needed.

An inactive chart cannot start a visit or issue a draft invoice (`422 PATIENT_INACTIVE`). Drafts do not block deactivation and may be deleted. Existing open bills on legacy inactive charts remain payable at the desk. Portal billing still requires an active chart. The [owner count](../LOCAL_DEV_NOTES.md#inactive-chart-counts) is read-only.

Cancelling an appointment does not alter a linked invoice. Staff decide whether to void it where permitted or keep it. The appointment picker and cancellation badge remain together in the [backlog](../BACKLOG.md).
