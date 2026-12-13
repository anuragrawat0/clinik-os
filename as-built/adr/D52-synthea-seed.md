# D52 · Synthea seed CLI

`pnpm seed:synthea --org <slug> <dir>` reads Synthea FHIR R4 transaction bundles and connects as `clinic_app`. A bundle maps to a verified patient and imported closed encounters with provider and facility display names, plus diagnoses, allergies, prescriptions and observations. Blood pressure and other component observations produce separate rows. Medication resources resolve RxNorm references and count as skipped resources because they create no separate row.

Each bundle writes through `runInTenant` in one transaction. Source keys use the existing partial unique indexes, and a rerun adds zero domain rows. A successful bundle emits one system audit row with its patient ID and counts. The CLI reports ordinal numbers for failed bundles and resource counts for the whole run.

The six bundled fixture files use `<Patient.id>.json`. Failed bundle ordinals follow the sorted filenames.
