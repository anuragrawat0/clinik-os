'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useHydrated } from '@/components/auth/use-hydrated';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { doctorProfileAccess, hasPermission } from '@/features/m1/permissions';
import { clinicPath, useClinic } from '@/features/m1/shell';
import { Heading, LoadError, Notice, Unavailable, textField } from '@/features/m1/ui';
import { apiClient } from '@/lib/api-client/client';
import { isProblem, resourceData } from '@/lib/api-client/problems';
import type { components } from '@/lib/api-client/schema';
import { useSingleFlightSubmit } from '@/lib/use-single-flight-submit';
import { DoctorAvailability } from './availability';
import { SlotLengthSelect } from './availability-controls';
import { doctorsKey } from './list';

type Doctor = components['schemas']['DoctorDto'];
type DoctorDetail = components['schemas']['DoctorDetailDto'];
type DoctorPatch = components['schemas']['DoctorPatchDto'];
const profilePath = '/api/v1/orgs/{orgId}/doctors/{doctorId}';
const profileKey = (orgId: string, doctorId: string) =>
  [...doctorsKey(orgId), 'detail', doctorId] as const;

function DoctorEditor({
  orgId,
  doctor,
  canEditProfile,
  canEditRegistration,
}: {
  orgId: string;
  doctor: Doctor;
  canEditProfile: boolean;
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
      cache.setQueryData<DoctorDetail>(
        profileKey(orgId, doctor.id),
        (current) => current && { ...current, ...profile },
      );
      await cache.invalidateQueries({ queryKey: [...doctorsKey(orgId), 'list'] });
    },
  });
  return (
    <form
      className="grid gap-4"
      method="post"
      aria-label="Edit doctor profile"
      aria-busy={save.isPending}
      onSubmit={(event) => {
        event.preventDefault();
        if (!hydrated || save.isPending) return;
        const data = new FormData(event.currentTarget);
        const body: DoctorPatch = {};
        if (canEditProfile) {
          body.specialty = textField(data, 'specialty') || null;
          body.bio = String(data.get('bio') ?? '') || null;
          body.defaultSlotMinutes = Number(data.get('defaultSlotMinutes'));
        }
        if (canEditRegistration)
          body.registrationNumber = textField(data, 'registrationNumber') || null;
        void runSubmit(() => save.mutateAsync(body));
      }}
    >
      <fieldset className="m-0 grid min-w-0 gap-4 border-0 p-0" disabled={save.isPending}>
        {canEditRegistration && (
          <FormField label="Registration number">
            {(props) => (
              <Input
                {...props}
                name="registrationNumber"
                maxLength={200}
                defaultValue={doctor.registrationNumber ?? ''}
              />
            )}
          </FormField>
        )}
        {canEditProfile && (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="Specialty">
                {(props) => (
                  <Input
                    {...props}
                    name="specialty"
                    maxLength={200}
                    defaultValue={doctor.specialty ?? ''}
                  />
                )}
              </FormField>
              <FormField label="Default slot length (minutes)">
                {(props) => (
                  <SlotLengthSelect
                    {...props}
                    name="defaultSlotMinutes"
                    minutes={doctor.defaultSlotMinutes}
                  />
                )}
              </FormField>
            </div>
            <FormField label="Bio">
              {(props) => (
                <textarea
                  {...props}
                  className="w-full resize-y rounded-md border border-input bg-card px-3 py-2 font-sans text-sm text-foreground focus-visible:outline-ring disabled:opacity-65"
                  name="bio"
                  rows={4}
                  maxLength={2000}
                  defaultValue={doctor.bio ?? ''}
                />
              )}
            </FormField>
          </>
        )}
      </fieldset>
      {save.isError && <LoadError error={save.error} />}
      {save.isSuccess && <Notice>Doctor profile saved.</Notice>}
      <div>
        <Button type="submit" disabled={!hydrated || save.isPending}>
          Save profile
        </Button>
      </div>
    </form>
  );
}

function DoctorDetails({ orgId, doctor }: { orgId: string; doctor: DoctorDetail }) {
  const { roles, user } = useClinic();
  const access = doctorProfileAccess(roles, user.id, doctor);

  return (
    <>
      <Heading title={doctor.displayName} />
      <Card className="grid gap-4" aria-label="Doctor profile">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Profile</CardTitle>
          <Badge tone={doctor.isActive ? 'positive' : 'negative'}>
            {doctor.isActive ? 'Active' : 'Inactive'}
          </Badge>
        </div>
        {(!access.canEditProfile || !access.canEditRegistration) && (
          <dl className="m-0 grid grid-cols-[minmax(6rem,1fr)_minmax(0,2fr)] gap-x-4 gap-y-2 text-sm [&_dd]:m-0 [&_dd]:wrap-anywhere [&_dd]:whitespace-pre-wrap [&_dt]:text-muted-foreground">
            {!access.canEditProfile && (
              <>
                <dt>Specialty</dt>
                <dd>{doctor.specialty ?? '—'}</dd>
                <dt>Default slot length</dt>
                <dd>{doctor.defaultSlotMinutes} minutes</dd>
                <dt>Bio</dt>
                <dd>{doctor.bio ?? '—'}</dd>
              </>
            )}
            {!access.canEditRegistration && (
              <>
                <dt>Registration number</dt>
                <dd>{doctor.registrationNumber ?? '—'}</dd>
              </>
            )}
          </dl>
        )}
        {(access.canEditProfile || access.canEditRegistration) && (
          <DoctorEditor orgId={orgId} doctor={doctor} {...access} />
        )}
      </Card>
      {doctor.isActive && doctor.branchIds?.length > 0 && (
        <DoctorAvailability orgId={orgId} doctor={doctor} />
      )}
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
  if (isProblem(profile.error, 'FORBIDDEN')) return <Unavailable />;
  return (
    <>
      <Link
        className="mb-3 inline-block text-sm font-semibold text-primary underline underline-offset-4"
        href={`${clinic}/doctors`}
      >
        Back to doctors
      </Link>
      {profile.isPending && <LoadingSkeleton label="Loading the doctor profile." />}
      {profile.isError && <LoadError error={profile.error} />}
      {profile.isSuccess && <DoctorDetails orgId={orgId} doctor={profile.data} />}
    </>
  );
}

export function DoctorProfile({ doctorId }: { doctorId: string }) {
  const { membership, roles, user } = useClinic();
  if (user.isPlatformAdmin || !hasPermission(roles, 'schedule.read')) return <Unavailable />;
  return (
    <Profile
      key={membership.organizationId}
      orgId={membership.organizationId}
      clinic={clinicPath(membership.organizationSlug)}
      doctorId={doctorId}
    />
  );
}
