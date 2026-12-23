# D38 — Availability can veto doctor role removal

## Decision

Scheduling listens to the existing `staff.role_changed` event in the caller's tenant transaction. For every removed doctor branch assignment, the handler looks for rules open through the branch's current calendar date and exceptions that end after the request clock. A branch-specific exception applies to its branch. An organization-wide unavailable exception applies to all of the doctor's branches.

A conflict throws `DOCTOR_HAS_SCHEDULE`, returned as HTTP 409. It rolls back role replacement or member removal, including profile lifecycle changes, session revocation, and the associated audit rows. Availability mutations acquire the same organization lock as role replacement and member removal and check current grants after acquiring it. The handler uses `context.tx`.

M2c also checks the doctor's appointments at the affected branch. Future appointments block role removal unless cancelled or marked no-show. Checked-in and in-progress appointments block role removal regardless of their start or end time.

## Evidence

- [Availability handler](../../apps/api/src/modules/scheduling/availability.service.ts)
- [Availability HTTP rollback and transaction tests](../../apps/api/test/http/m2b-availability.e2e.spec.ts)
- [Appointment role-removal tests](../../apps/api/test/http/m2c-appointments.e2e.spec.ts)

## Amendment · 2026-12-22

Keep the veto for checked-in and in-progress visits. A scheduled or confirmed visit in any mode blocks removal while its end is in the future. A video visit also blocks removal for the remaining join window of its live session. Completed and cancelled visits do not veto removal.
