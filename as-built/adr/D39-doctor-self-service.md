# D39 — Doctor self-service and availability management

## Decision

This decision supersedes the doctor profile and availability management rows of RBAC_MATRIX §3.2. The doctor can edit their own active profile's specialty, bio and default slot length. The organization owner can edit registration numbers across the organization. A profile patch can include fields from both grants when the caller holds both grants for that record. The display name is set when the doctor profile is created.

Doctors can change their own weekly hours and exceptions. Receptionists can change weekly hours and branch-specific exceptions in their assigned branches. The doctor can also manage their own all-branch leave. The organization owner, organization admin and branch manager can read availability within their existing scopes. Grants are cumulative when a staff member holds more than one role.

`doctor.profile.manage` uses Own scope, `doctor.registration.manage` uses organization scope and `doctor.schedule.manage` uses Own and branch scope. Appointment overrides use `appointment.override_availability` with the existing §3.2 grants. Scheduling checks field, ownership and branch access before writing. The UI shows the editing controls for the applicable grants.

## Evidence

- [Doctor profile authorization](../../apps/api/test/http/m2a-doctors.e2e.spec.ts)
- [Availability authorization](../../apps/api/test/http/m2b-availability.e2e.spec.ts)
- [D25 route authorization sweep](../../apps/api/test/http/tenancy-slice2-review.e2e.spec.ts)
