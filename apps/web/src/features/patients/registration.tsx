'use client';

import { useMutation } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState, type RefObject } from 'react';
import { useHydrated } from '@/components/auth/use-hydrated';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { hasPermission } from '@/features/m1/permissions';
import { clinicPath, useClinic } from '@/features/m1/shell';
import { Dialog, Heading, LoadError, Notice, Unavailable } from '@/features/m1/ui';
import { isProblem, problemMessage } from '@/lib/api-client/problems';
import { useSingleFlightSubmit } from '@/lib/use-single-flight-submit';
import {
  clinicToday,
  DemographicsFields,
  DemographicsOptionsStatus,
  readDemographicsForm,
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
  returnFocus,
}: {
  result: DuplicateResult;
  clinic: string;
  busy: boolean;
  error: unknown;
  onClose: () => void;
  onCreate: (body: PatientCreate) => void;
  returnFocus?: RefObject<HTMLButtonElement | null>;
}) {
  return (
    <Dialog
      title="Possible duplicate patients"
      confirmation={{
        message: problemMessage(result.duplicate),
        cancel: 'Back to details',
        action: (
          <Button
            type="button"
            disabled={busy}
            onClick={() => onCreate({ ...result.body, acknowledgeDuplicates: true })}
          >
            Create anyway
          </Button>
        ),
      }}
      onClose={onClose}
      busy={busy}
      wide
      returnFocus={returnFocus}
    >
      <DuplicateMatches matches={result.duplicate.matches} clinic={clinic} registration />
      {result.duplicate.truncated && (
        <Notice>More possible matches exist — refine the details.</Notice>
      )}
      {error != null && <LoadError error={error} />}
    </Dialog>
  );
}

export function RegisterPatient() {
  const { membership, roles, user } = useClinic();
  if (user.isPlatformAdmin || !hasPermission(roles, 'patient.demographics')) return <Unavailable />;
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
  const submit = useRef<HTMLButtonElement>(null);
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

  if (isProblem(options.error, 'FORBIDDEN')) return <Unavailable />;
  return (
    <>
      <Link
        className="mb-3 inline-block text-sm font-semibold text-primary underline underline-offset-4"
        href={`${clinic}/patients`}
      >
        Back to patients
      </Link>
      <Heading title="Register patient" />
      <DemographicsOptionsStatus error={options.error} loading={options.loading} />
      {timeZone && !options.error && !options.loading && (
        <Card>
          <form
            className="grid gap-4"
            method="post"
            aria-label="Register patient"
            aria-busy={busy}
            autoComplete="off"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              if (!hydrated || busy || warning) return;
              const demographics = readDemographicsForm(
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
            <fieldset className="m-0 min-w-0 border-0 p-0" disabled={busy}>
              <DemographicsFields
                branches={options.branches}
                today={clinicToday(timeZone)}
                errors={validation}
              />
            </fieldset>
            {!warning && registration.isError && <LoadError error={registration.error} />}
            <div>
              <Button ref={submit} type="submit" disabled={!hydrated || busy || Boolean(warning)}>
                Register patient
              </Button>
            </div>
          </form>
        </Card>
      )}
      {warning && (
        <DuplicateWarning
          result={warning}
          clinic={clinic}
          busy={busy}
          error={registration.error}
          returnFocus={submit}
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
