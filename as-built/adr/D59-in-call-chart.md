# D59 · In-call chart

The owner approved showing the full patient chart in the assigned doctor's consultation side panel for the M4 demo. The panel uses the existing chart read service and shares the patient chart display. It addresses the video session and checks the doctor's assignment and chart permission. Every chart read is audited under [D46](D46-clinical-read-audit.md).

[D72](D72-chart-pages.md) bounds the chart. It shows the latest 20 lab results and the latest 20 visits. Older pages are read through the video session with the same doctor assignment check, permission and audit. Allergies, problems and active medications are always complete.

Before D72, the M3 audit measured a 566,995-byte seeded chart with 1,057 lab entries and 109 timeline entries.
