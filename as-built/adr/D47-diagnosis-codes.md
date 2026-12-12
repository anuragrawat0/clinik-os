# D47 · Diagnosis codes

The encounter diagnosis picker offers 50 common ICD-10-CM codes and their descriptions from `packages/shared`. The API accepts ICD-10 and SNOMED codes that match the shared format validation, with a display of up to 300 characters. Slice 3b Synthea imports will use the same validation.

- [Shared picker and validation](../../packages/shared/src/diagnosis.ts)
- [Diagnosis routes](../../apps/api/src/modules/emr/emr.controller.ts)
