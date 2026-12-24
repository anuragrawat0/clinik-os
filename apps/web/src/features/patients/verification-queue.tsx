'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useHydrated } from '@/components/auth/use-hydrated';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { rowLink } from '@/components/ui/table';
import { hasPermission } from '@/features/m1/permissions';
import { clinicPath, useClinic } from '@/features/m1/shell';
import { Empty, Heading, LoadError, LoadMore, Notice, Unavailable } from '@/features/m1/ui';
import { isProblem, problemMessage } from '@/lib/api-client/problems';
import { useSingleFlightSubmit } from '@/lib/use-single-flight-submit';
import { MarkDuplicateForm } from './disposition';
import { DuplicatePanel } from './duplicates';
import {
  usePatientAction,
  usePatientSearch,
  usePossibleDuplicates,
  type Patient,
} from './patient-data';
import { patientHref, patientName, RegistryBadge } from './search';

const pending = { verification: 'pending', status: 'active' } as const;

function QueueItem({
  orgId,
  clinic,
  patient,
  onResolved,
}: {
  orgId: string;
  clinic: string;
  patient: Patient;
  onResolved: () => void;
}) {
  const hydrated = useHydrated();
  const duplicates = usePossibleDuplicates(orgId, patient.id);
  const action = usePatientAction(orgId, patient.id, onResolved);
  const runSubmit = useSingleFlightSubmit();
  const matches = duplicates.data?.pages.flatMap(({ items }) => items) ?? [];
  const hasMatches = !duplicates.isError || duplicates.isFetchNextPageError;

  return (
    <Card className="mb-4 grid gap-5 lg:grid-cols-2">
      <div className="grid content-start justify-items-start gap-2">
        <CardTitle>{patientName(patient)}</CardTitle>
        <p>
          <Link className={rowLink} prefetch={false} href={patientHref(clinic, patient.id)}>
            {patient.mrn}
          </Link>
          {' · '}
          <time dateTime={patient.dateOfBirth}>{patient.dateOfBirth}</time>
        </p>
        <p>
          <RegistryBadge value={patient.verificationStatus} />
        </p>
        <Button
          type="button"
          disabled={!hydrated || action.isPending}
          onClick={() => void runSubmit(() => action.mutateAsync({ kind: 'verify' }))}
        >
          Verify
        </Button>
        {action.isError && !isProblem(action.error, 'PATIENT_STATE_CHANGED') && (
          <LoadError error={action.error} />
        )}
      </div>
      <div className="grid min-w-0 content-start gap-2 max-lg:border-t max-lg:border-border max-lg:pt-4">
        <h3>Possible duplicates</h3>
        <DuplicatePanel clinic={clinic} query={duplicates} />
        {hasMatches && (
          <MarkDuplicateForm
            orgId={orgId}
            patientId={patient.id}
            matches={matches}
            disabled={action.isPending}
            onMark={(body) =>
              void runSubmit(() => action.mutateAsync({ kind: 'markDuplicate', body }))
            }
          />
        )}
      </div>
    </Card>
  );
}

function Queue({ orgId, clinic }: { orgId: string; clinic: string }) {
  const [resolved, setResolved] = useState(false);
  const queue = usePatientSearch(orgId, 'verification-queue', pending);
  const patients = queue.data?.pages.flatMap(({ items }) => items) ?? [];
  if (isProblem(queue.error, 'FORBIDDEN')) return <Unavailable />;
  return (
    <>
      <Heading title="Verification queue" />
      {resolved && <Notice>{problemMessage({ code: 'PATIENT_STATE_CHANGED' })}</Notice>}
      {queue.isPending && <LoadingSkeleton label="Loading pending patients." />}
      {queue.isError && !queue.isFetchNextPageError && <LoadError error={queue.error} />}
      {queue.data && (!queue.isError || queue.isFetchNextPageError) && (
        <>
          {queue.isSuccess && patients.length === 0 && (
            <Empty>No patients are waiting for verification.</Empty>
          )}
          {patients.map((patient) => (
            <QueueItem
              key={patient.id}
              orgId={orgId}
              clinic={clinic}
              patient={patient}
              onResolved={() => setResolved(true)}
            />
          ))}
          {queue.hasNextPage && (
            <LoadMore
              load={() => void queue.fetchNextPage()}
              busy={queue.isFetching}
              error={queue.isFetchNextPageError ? queue.error : null}
            />
          )}
        </>
      )}
    </>
  );
}

export function VerificationQueue() {
  const { membership, roles, user } = useClinic();
  if (user.isPlatformAdmin || !hasPermission(roles, 'patient.verify')) return <Unavailable />;
  return (
    <Queue
      key={membership.organizationId}
      orgId={membership.organizationId}
      clinic={clinicPath(membership.organizationSlug)}
    />
  );
}
