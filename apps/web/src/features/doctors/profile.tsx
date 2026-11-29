'use client';

import { hasScope, rolePermissions } from '@clinik/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useHydrated } from '@/components/auth/use-hydrated';
import { Button } from '@/components/ui/button';
import { useMembers } from '@/features/m1/clinic-data';
import { canManageBranch, doctorProfileAccess, hasPermission } from '@/features/m1/permissions';
import { clinicPath, useClinic } from '@/features/m1/shell';
import { Heading, LoadError, Notice, PermissionDenied, textField } from '@/features/m1/ui';
import { apiClient } from '@/lib/api-client/client';
import { resourceData } from '@/lib/api-client/problems';
import type { components } from '@/lib/api-client/schema';
import { useSingleFlightSubmit } from '@/lib/use-single-flight-submit';
import { doctorsKey } from './list';

type Doctor = components['schemas']['DoctorDto'];
type DoctorPatch = components['schemas']['DoctorPatchDto'];
const profilePath = '/api/v1/orgs/{orgId}/doctors/{doctorId}';
const profileKey = (orgId: string, doctorId: string) =>
  [...doctorsKey(orgId), 'detail', doctorId] as const;

export function DoctorEditor({
  orgId,
  doctor,
  canEditRegistration,
}: {
  orgId: string;
  doctor: Doctor;
  canEditRegistration: boolean;
}) {
  const cache = useQueryClient();
  const hydrated = useHydrated();
  const runSubmit = useSingleFlightSubmit();
  const save = useMutation({
    mutationFn: async (body: DoctorPatch) =>
      resourceData(
        await apiClient.PATCH(profilePath, {
          params: { path: { orgId, doctorId: doctor.id } },
          body,
        }),
      ),
    onSuccess: async (profile) => {
      cache.setQueryData(profileKey(orgId, doctor.id), profile);
      await cache.invalidateQueries({ queryKey: [...doctorsKey(orgId), 'list'] });
    },
  });
  return (
    <form
      className="m1-form"
      method="post"
      aria-label="Edit doctor profile"
      aria-busy={save.isPending}
      onSubmit={(event) => {
        event.preventDefault();
        if (!hydrated || save.isPending) return;
        const data = new FormData(event.currentTarget);
        const body: DoctorPatch = {
          specialty: textField(data, 'specialty') || null,
          bio: String(data.get('bio') ?? '') || null,
          defaultSlotMinutes: Number(data.get('defaultSlotMinutes')),
        };
        if (canEditRegistration)
          body.registrationNumber = textField(data, 'registrationNumber') || null;
        void runSubmit(() => save.mutateAsync(body));
      }}
    >
      <fieldset disabled={save.isPending}>
        <div className="registry-fields">
          <label className="m1-field">
            Specialty
            <input name="specialty" maxLength={200} defaultValue={doctor.specialty ?? ''} />
          </label>
          <label className="m1-field">
            Registration number
            <input
              name="registrationNumber"
              maxLength={200}
              defaultValue={doctor.registrationNumber ?? ''}
              readOnly={!canEditRegistration}
            />
          </label>
          <label className="m1-field">
            Default slot length (minutes)
            <input
              name="defaultSlotMinutes"
              type="number"
              min={5}
              max={240}
              step={1}
              required
              defaultValue={doctor.defaultSlotMinutes}
            />
          </label>
        </div>
        <label className="m1-field">
          Bio
          <textarea name="bio" rows={4} maxLength={2000} defaultValue={doctor.bio ?? ''} />
        </label>
      </fieldset>
      {save.isError && <LoadError error={save.error} />}
      {save.isSuccess && <Notice>Doctor profile saved.</Notice>}
      <div className="m1-actions">
        <Button type="submit" disabled={!hydrated || save.isPending}>
          Save profile
        </Button>
      </div>
    </form>
  );
}

function DoctorDetails({ orgId, doctor }: { orgId: string; doctor: Doctor }) {
  const { roles, user } = useClinic();
  const orgWide = canManageBranch(roles, 'doctor.profile.manage', null);
  const hasBranchGrant = roles.some(({ role }) =>
    hasScope(rolePermissions[role]['doctor.profile.manage'], 'B'),
  );
  const needsAssignments = !orgWide && hasBranchGrant;
  const members = useMembers(orgId, needsAssignments);
  const member =
    needsAssignments && members.isSuccess
      ? members.data.find(({ userId }) => userId === doctor.userId)
      : undefined;
  const branches =
    member?.roles.flatMap(({ role, branchId }) =>
      role === 'doctor' && branchId ? [branchId] : [],
    ) ?? [];
  const access = doctorProfileAccess(roles, user.id, doctor, branches);

  return (
    <>
      <Heading title={doctor.displayName} />
      <section className="m1-panel" aria-label="Doctor profile">
        <h2>Profile</h2>
        <p>{doctor.isActive ? 'Active' : 'Inactive'}</p>
        {needsAssignments && members.isPending && <Notice>Checking branch assignments…</Notice>}
        {needsAssignments && members.isError && <LoadError error={members.error} />}
        {access.canEdit ? (
          <DoctorEditor
            key={String(access.canEditRegistration)}
            orgId={orgId}
            doctor={doctor}
            canEditRegistration={access.canEditRegistration}
          />
        ) : (
          <dl className="registry-details">
            <dt>Specialty</dt>
            <dd>{doctor.specialty ?? '—'}</dd>
            <dt>Registration number</dt>
            <dd>{doctor.registrationNumber ?? '—'}</dd>
            <dt>Default slot length</dt>
            <dd>{doctor.defaultSlotMinutes} minutes</dd>
            <dt>Bio</dt>
            <dd>{doctor.bio ?? '—'}</dd>
          </dl>
        )}
      </section>
    </>
  );
}

function Profile({ orgId, clinic, doctorId }: { orgId: string; clinic: string; doctorId: string }) {
  const profile = useQuery({
    queryKey: profileKey(orgId, doctorId),
    queryFn: async ({ signal }) =>
      resourceData(
        await apiClient.GET(profilePath, { params: { path: { orgId, doctorId } }, signal }),
      ),
  });
  return (
    <>
      <Link className="m1-back" href={`${clinic}/doctors`}>
        Back to doctors
      </Link>
      {profile.isPending && <Notice>Loading doctor…</Notice>}
      {profile.isError && <LoadError error={profile.error} />}
      {profile.isSuccess && <DoctorDetails orgId={orgId} doctor={profile.data} />}
    </>
  );
}

export function DoctorProfile({ doctorId }: { doctorId: string }) {
  const { membership, roles, user } = useClinic();
  if (user.isPlatformAdmin || !hasPermission(roles, 'schedule.read')) return <PermissionDenied />;
  return (
    <Profile
      key={membership.organizationId}
      orgId={membership.organizationId}
      clinic={clinicPath(membership.organizationSlug)}
      doctorId={doctorId}
    />
  );
}
