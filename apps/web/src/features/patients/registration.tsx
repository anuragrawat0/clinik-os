'use client';

import { useMutation } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useHydrated } from '@/components/auth/use-hydrated';
import { Button } from '@/components/ui/button';
import { hasPermission } from '@/features/m1/permissions';
import { clinicPath, useClinic } from '@/features/m1/shell';
import { Dialog, Heading, LoadError, Notice, PermissionDenied } from '@/features/m1/ui';
import { problemMessage } from '@/lib/api-client/problems';
import { useSingleFlightSubmit } from '@/lib/use-single-flight-submit';
import {
  clinicToday,
  DemographicsFields,
  DemographicsOptionsStatus,
  readDemographics,
  useDemographicsOptions,
  type DemographicsErrors,
} from './demographics';
import { DuplicateMatches } from './duplicates';
import { registerPatient, type PatientCreate } from './patient-data';
import { patientHref } from './search';

type DuplicateResult = Extract<Awaited<ReturnType<typeof registerPatient>>, { duplicate: unknown }>;

export function DuplicateWarning({
  result,
  clinic,
  busy,
  error,
  onClose,
  onCreate,
}: {
  result: DuplicateResult;
  clinic: string;
  busy: boolean;
  error: unknown;
  onClose: () => void;
  onCreate: (body: PatientCreate) => void;
}) {
  return (
    <Dialog title="Possible duplicate patients" onClose={onClose} busy={busy} wide>
      <p>{problemMessage(result.duplicate)}</p>
      <DuplicateMatches matches={result.duplicate.matches} clinic={clinic} registration />
      {result.duplicate.truncated && (
        <Notice>More possible matches exist — refine the details</Notice>
      )}
      {error != null && <LoadError error={error} />}
      <div className="m1-actions">
        <Button type="button" tone="quiet" disabled={busy} onClick={onClose}>
          Back to details
        </Button>
        <Button
          type="button"
          disabled={busy}
          onClick={() => onCreate({ ...result.body, acknowledgeDuplicates: true })}
        >
          Create anyway
        </Button>
      </div>
    </Dialog>
  );
}

export function RegisterPatient() {
  const { membership, roles, user } = useClinic();
  if (user.isPlatformAdmin || !hasPermission(roles, 'patient.demographics'))
    return <PermissionDenied />;
  return (
    <RegistrationForm
      key={membership.organizationId}
      orgId={membership.organizationId}
      clinic={clinicPath(membership.organizationSlug)}
    />
  );
}

export function RegistrationForm({ orgId, clinic }: { orgId: string; clinic: string }) {
  const router = useRouter();
  const hydrated = useHydrated();
  const runSubmit = useSingleFlightSubmit();
  const options = useDemographicsOptions(orgId);
  const [warning, setWarning] = useState<DuplicateResult>();
  const [validation, setValidation] = useState<DemographicsErrors>();
  const registration = useMutation({
    gcTime: 0,
    mutationFn: (body: PatientCreate) => registerPatient(orgId, body),
    onSuccess: (result) => {
      if (result.duplicate) {
        setWarning(result);
      } else {
        setWarning(undefined);
        router.push(patientHref(clinic, result.patient.id));
      }
    },
  });
  const timeZone = options.timeZone;
  const busy = registration.isPending || Boolean(registration.data?.patient);

  return (
    <>
      <Link className="m1-back" href={`${clinic}/patients`}>
        Back to patients
      </Link>
      <Heading title="Register patient" />
      <DemographicsOptionsStatus error={options.error} loading={options.loading} />
      {timeZone && !options.error && !options.loading && (
        <form
          className="m1-form m1-panel"
          method="post"
          aria-label="Register patient"
          aria-busy={busy}
          autoComplete="off"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (!hydrated || busy || warning) return;
            const demographics = readDemographics(
              new FormData(event.currentTarget),
              clinicToday(timeZone),
            );
            if ('errors' in demographics) {
              setValidation(demographics.errors);
              return;
            }
            setValidation(undefined);
            void runSubmit(() =>
              registration.mutateAsync({ ...demographics, acknowledgeDuplicates: false }),
            );
          }}
        >
          <fieldset disabled={busy}>
            <DemographicsFields
              branches={options.branches}
              today={clinicToday(timeZone)}
              errors={validation}
            />
          </fieldset>
          {!warning && registration.isError && <LoadError error={registration.error} />}
          <div className="m1-actions">
            <Button type="submit" disabled={!hydrated || busy || Boolean(warning)}>
              Register patient
            </Button>
          </div>
        </form>
      )}
      {warning && (
        <DuplicateWarning
          result={warning}
          clinic={clinic}
          busy={busy}
          error={registration.error}
          onClose={() => {
            registration.reset();
            setWarning(undefined);
          }}
          onCreate={(body) => {
            if (!hydrated || busy) return;
            void runSubmit(() => registration.mutateAsync(body));
          }}
        />
      )}
    </>
  );
}
