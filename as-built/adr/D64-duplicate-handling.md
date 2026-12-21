# D64 · Duplicate handling at registration

Accepted for M6 by the owner under D6 and D19.

Run the M2 duplicate query for a new profile regardless of whether a match exists. Always create the pending record. Keep candidates in the staff verification queue. Send the same 202 body and headers, with password hashing on both paths and delivery outside the response path. Under the 2026-12-21 owner amendment, compare response bytes and headers and require a spread of at most 3 ms between medians from 60 measurements per case after warm-up. See [D63](D63-patient-registration.md).

Staff verify or mark the new record as a duplicate. No automated merging or transfer of clinical history is allowed. A patient needs an explicit staff invitation to access a different record. The 2026-12-21 amendment covers self-registered records found to be duplicates either before or after desk verification. Acceptance checks that the old chart is inactive and staff recorded the invited chart as its duplicate target. An active chart or an unrelated deactivation never qualifies. Replace only that clinic's link. Both charts and all original appointment associations remain intact.

## Owner amendment · 2026-12-21

Compare registration response bytes and headers and measure the 3 ms median bound with 60 warmed samples per case. A staff invitation can replace a duplicate link before or after desk verification only for an inactive self-registration with the recorded target in that clinic.

## Amendment · 2026-12-22

[D67](D67-inactive-charts.md) applies to duplicate marking and ordinary deactivation. Block open work, preview the affected future visits and cancel them on the original chart. Rebook separately on the surviving chart. Accepting an invitation still changes only the patient link.
