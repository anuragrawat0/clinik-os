# D34 — Doctor profiles follow staff roles

## Context

A doctor's branch assignments already live in tenancy. Maintaining a separate profile creation endpoint would allow assignments and profiles to diverge.

## Decision

The Nest application publishes `staff.role_changed` in the caller's transaction after the tenancy audit row. The event carries the organization, user, and role assignments before and after the change. Scheduling handles the event inline. It creates the profile when the first doctor role is gained, reactivates the same row on regrant, and deactivates it when the final doctor role is lost. Creation uses the user's full name and a default slot length of 15 minutes. A lifecycle transition writes its own audit row. If a handler throws, the transaction rolls back all of those writes.

Migration 0004 materializes doctor profiles for active memberships with existing doctor assignments. The migration uses transaction-local tenant context. Scheduling exposes list, detail and patch operations under the organization. Profile patch authorization uses `doctor.profile.manage`, a grant separate from `doctor.schedule.manage`, with branch and ownership checks. This brings the permission catalogue to 38 strings. The doctor controller hides its routes from platform admins. Tenancy uses the core event bus and dependency-cruiser enforces its module boundary.

## Supersedes

- ARCHITECTURE §3.3 and §6.2. Tenancy publishes an in-process event. The doctor routes omit collection POST.
- RBAC_MATRIX §3.2. Profile patch uses the explicit doctor profile permission.

## Evidence

- [Transactional event bus](../../apps/api/src/core/events/index.ts)
- [Doctor profile handler](../../apps/api/src/modules/scheduling/doctor.service.ts)
- [Doctor lifecycle, authorization and rollback tests](../../apps/api/test/http/m2a-doctors.e2e.spec.ts)

## Catalogue note · 2026-12-07

The current permission catalogue has 40 actions. See [AS_BUILT.md](../AS_BUILT.md#m1).
