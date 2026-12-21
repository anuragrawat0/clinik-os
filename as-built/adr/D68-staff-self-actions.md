# D68 · Staff actions on a linked personal chart

Accepted by the owner for M7 on 2026-12-22.

Staff may have a patient link in the same clinic. After ordinary role and resource checks, compare the actor's self link to the target chart inside the tenant transaction. Use the chart on the stored resource for dependent actions. Matching names and email addresses are irrelevant.

Refuse verification, marking duplicate, deactivation, encounter opening, prescription signing, invoice issue or void, recording payment and claim creation, editing, submission, decision and payment. Return `403 SELF_ACTION_FORBIDDEN`. After rollback, record `staff.self_action.denied` through the audit writer with actor, roles, tenant and patient reference. Metadata carries the operation only.

Staff reads retain normal role, scope and clinical audit rules. Portal access still uses the patient link independently of staff grants.
