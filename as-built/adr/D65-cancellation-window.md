# D65 · Patient cancellation window

Accepted for M6 by the owner under A14.

Check ownership before deciding whether a cancellation is allowed. A patient can cancel a scheduled or confirmed appointment if the start is strictly more than 24 hours away. Compare instants using the server clock. At exactly 24 hours, closer to the visit or for another status, return 422 `CANCELLATION_WINDOW_CLOSED` and direct the patient to contact the clinic.

Use the existing scheduling transition. D41 queues the notice and cancels the reminder. D55 closes a provisioned video room through the provider after commit. Staff cancellation rules remain separate.
