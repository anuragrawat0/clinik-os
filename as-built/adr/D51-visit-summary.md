# D51 · Patient visit summary

The encounter doctor can write a separate patient-facing summary of up to 4,000 characters. The summary can be released once the encounter is closed and the saved text is nonempty. Release freezes the text. Subsequent writes return `409 SUMMARY_RELEASED`.

Staff doctors can read summaries across branches. Reads are audited under D46. The workspace confirms release and displays the saved text read-only afterward. The patient portal will apply D5 in M6.
