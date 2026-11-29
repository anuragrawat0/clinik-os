'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useHydrated } from '@/components/auth/use-hydrated';
import { Button } from '@/components/ui/button';
import { hasPermission } from '@/features/m1/permissions';
import { clinicPath, useClinic } from '@/features/m1/shell';
import { Heading, LoadError, LoadMore, Notice, PermissionDenied } from '@/features/m1/ui';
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
    <article className="m1-panel registry-queue-item">
      <div>
        <h2>{patientName(patient)}</h2>
        <p>
          <Link className="m1-back" prefetch={false} href={patientHref(clinic, patient.id)}>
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
      <div>
        <h3>Possible duplicates</h3>
        <DuplicatePanel clinic={clinic} query={duplicates} />
        {hasMatches && (
          <MarkDuplicateForm
            matches={matches}
            disabled={action.isPending}
            onMark={(body) =>
              void runSubmit(() => action.mutateAsync({ kind: 'markDuplicate', body }))
            }
          />
        )}
      </div>
    </article>
  );
}

function Queue({ orgId, clinic }: { orgId: string; clinic: string }) {
  const [resolved, setResolved] = useState(false);
  const queue = usePatientSearch(orgId, 'verification-queue', pending);
  const patients = queue.data?.pages.flatMap(({ items }) => items) ?? [];
  return (
    <>
      <Heading title="Verification queue" />
      {resolved && <Notice>{problemMessage({ code: 'PATIENT_STATE_CHANGED' })}</Notice>}
      {queue.isPending && <Notice>Loading pending patients…</Notice>}
      {queue.isError && !queue.isFetchNextPageError && <LoadError error={queue.error} />}
      {queue.data && (!queue.isError || queue.isFetchNextPageError) && (
        <>
          {patients.length === 0 && (
            <p className="m1-empty">No patients are waiting for verification.</p>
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
  if (user.isPlatformAdmin || !hasPermission(roles, 'patient.verify')) return <PermissionDenied />;
  return (
    <Queue
      key={membership.organizationId}
      orgId={membership.organizationId}
      clinic={clinicPath(membership.organizationSlug)}
    />
  );
}
