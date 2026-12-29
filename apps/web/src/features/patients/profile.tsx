'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useHydrated } from '@/components/auth/use-hydrated';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { UpcomingAppointments } from '@/features/appointments/upcoming';
import { hasPermission } from '@/features/m1/permissions';
import { clinicPath, useClinic } from '@/features/m1/shell';
import { BackLink, Confirm, Heading, LoadError, Unavailable } from '@/features/m1/ui';
import { isProblem } from '@/lib/api-client/problems';
import { useSingleFlightSubmit } from '@/lib/use-single-flight-submit';
import {
  clinicToday,
  DemographicsDetails,
  DemographicsFields,
  DemographicsOptionsStatus,
  readDemographicsForm,
  useDemographicsOptions,
  type DemographicsErrors,
} from './demographics';
import { DeactivatePatientDialog } from './disposition';
import { DuplicatePanel } from './duplicates';
import { Insurance } from './insurance';
import {
  usePatient,
  usePatientAction,
  usePossibleDuplicates,
  type Demographics,
  type Patient,
} from './patient-data';
import { patientName, RegistryBadge } from './search';
import { PortalInvitation } from './portal-invitation';

function DemographicsEditor({
  orgId,
  patient,
  onClose,
}: {
  orgId: string;
  patient: Patient;
  onClose: () => void;
}) {
  const options = useDemographicsOptions(orgId);
  const hydrated = useHydrated();
  const runSubmit = useSingleFlightSubmit();
  const [validation, setValidation] = useState<DemographicsErrors>();
  const save = usePatientAction(orgId, patient.id);
  const timeZone = options.timeZone;
  return (
    <>
      <DemographicsOptionsStatus error={options.error} loading={options.loading} />
      {timeZone && !options.error && !options.loading ? (
        <form
          className="grid gap-4"
          method="post"
          aria-label="Edit demographics"
          aria-busy={save.isPending}
          autoComplete="off"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (!hydrated || save.isPending) return;
            const data = new FormData(event.currentTarget);
            const demographics = readDemographicsForm(data, clinicToday(timeZone));
            if ('errors' in demographics) {
              setValidation(demographics.errors);
              return;
            }
            const body = Object.fromEntries(
              (Object.keys(demographics) as Array<keyof Demographics>)
                .filter((key) => data.has(key) && demographics[key] !== (patient[key] ?? null))
                .map((key) => [key, demographics[key]]),
            );
            if (Object.keys(body).length === 0) {
              onClose();
              return;
            }
            setValidation(undefined);
            void runSubmit(async () => {
              await save.mutateAsync({ kind: 'edit', body });
              onClose();
            });
          }}
        >
          <fieldset className="m-0 min-w-0 border-0 p-0" disabled={save.isPending}>
            <DemographicsFields
              patient={patient}
              branches={options.branches}
              today={clinicToday(timeZone)}
              errors={validation}
            />
          </fieldset>
          {save.isError && <LoadError error={save.error} />}
          <div className="flex flex-wrap gap-2">
            <Button type="button" tone="quiet" onClick={onClose} disabled={save.isPending}>
              Cancel
            </Button>
            <Button type="submit" disabled={!hydrated || save.isPending}>
              Save demographics
            </Button>
          </div>
        </form>
      ) : (
        <Button type="button" tone="quiet" onClick={onClose}>
          Cancel
        </Button>
      )}
    </>
  );
}

function ProfileDuplicates({
  orgId,
  patientId,
  clinic,
}: {
  orgId: string;
  patientId: string;
  clinic: string;
}) {
  const duplicates = usePossibleDuplicates(orgId, patientId);
  return (
    <Card className="grid gap-2" aria-label="Possible duplicates">
      <CardTitle>Possible duplicates</CardTitle>
      <DuplicatePanel clinic={clinic} query={duplicates} />
    </Card>
  );
}

export function PatientProfileContent({
  patient,
  orgId,
  clinic,
}: {
  patient: Patient;
  orgId: string;
  clinic: string;
}) {
  const { roles } = useClinic();
  const hydrated = useHydrated();
  const runSubmit = useSingleFlightSubmit();
  const verify = usePatientAction(orgId, patient.id);
  const [editing, setEditing] = useState(false);
  const [deactivating, setDeactivating] = useState(false);
  const [reactivating, setReactivating] = useState(false);
  const reactivate = usePatientAction(orgId, patient.id);
  const active = patient.status === 'active';
  const canVerify = hasPermission(roles, 'patient.verify');
  const canDeactivate = hasPermission(roles, 'patient.deactivate');
  const canEdit = hasPermission(roles, 'patient.demographics');

  return (
    <>
      <Heading
        title={patient.mrn}
        detail={
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <strong className="mr-1 text-base">{patientName(patient)}</strong>
            <RegistryBadge value={patient.status} />
            <RegistryBadge value={patient.verificationStatus} />
          </div>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {(hasPermission(roles, 'clinical.read') || hasPermission(roles, 'audit.read')) && (
              <Button asChild tone="quiet">
                <Link href={`${clinic}/patients/${patient.id}/chart`}>
                  {hasPermission(roles, 'clinical.read')
                    ? 'Patient chart'
                    : 'Who accessed this record'}
                </Link>
              </Button>
            )}
            {canVerify && active && patient.verificationStatus === 'pending' && (
              <Button
                type="button"
                disabled={!hydrated || verify.isPending}
                onClick={() => void runSubmit(() => verify.mutateAsync({ kind: 'verify' }))}
              >
                Verify
              </Button>
            )}
            {canDeactivate && active && (
              <Button type="button" tone="quiet" onClick={() => setDeactivating(true)}>
                Deactivate
              </Button>
            )}
            {canDeactivate && patient.status === 'inactive' && (
              <Button type="button" tone="quiet" onClick={() => setReactivating(true)}>
                Reactivate
              </Button>
            )}
          </div>
        }
      />
      {verify.isError && <LoadError error={verify.error} />}
      {canVerify && active && patient.verificationStatus === 'verified' && (
        <PortalInvitation orgId={orgId} patientId={patient.id} email={patient.email ?? null} />
      )}
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(340px,2fr)]">
        <div className="grid min-w-0 gap-4">
          <Card className="grid gap-3" aria-label="Demographics">
            <CardTitle>Demographics</CardTitle>
            {editing && canEdit ? (
              <DemographicsEditor
                orgId={orgId}
                patient={patient}
                onClose={() => setEditing(false)}
              />
            ) : (
              <>
                <DemographicsDetails patient={patient} orgId={orgId} />
                {canEdit && (
                  <Button
                    className="justify-self-start"
                    type="button"
                    tone="quiet"
                    onClick={() => setEditing(true)}
                  >
                    Edit demographics
                  </Button>
                )}
              </>
            )}
          </Card>
          {canVerify && <ProfileDuplicates orgId={orgId} patientId={patient.id} clinic={clinic} />}
        </div>
        <div className="grid min-w-0 gap-4">
          {hasPermission(roles, 'appointment.read') && (
            <UpcomingAppointments orgId={orgId} patientId={patient.id} />
          )}
          <Insurance
            orgId={orgId}
            patientId={patient.id}
            canManage={hasPermission(roles, 'insurance.manage')}
          />
        </div>
      </div>
      {reactivating && canDeactivate && (
        <Confirm
          title="Reactivate patient?"
          message="This patient can be booked again. Visits that were cancelled are not restored. Book again any that are still needed."
          submit="Reactivate"
          tone="primary"
          onClose={() => setReactivating(false)}
          action={async () => {
            await reactivate.mutateAsync({ kind: 'reactivate' });
          }}
        />
      )}
      {deactivating && canDeactivate && (
        <DeactivatePatientDialog
          orgId={orgId}
          clinic={clinic}
          patientId={patient.id}
          onClose={() => setDeactivating(false)}
        />
      )}
    </>
  );
}

function Profile({
  orgId,
  clinic,
  patientId,
}: {
  orgId: string;
  clinic: string;
  patientId: string;
}) {
  const patient = usePatient(orgId, patientId);
  if (isProblem(patient.error, 'FORBIDDEN')) return <Unavailable />;
  return (
    <>
      <BackLink href={`${clinic}/patients`}>Back to patients</BackLink>
      {patient.isPending && <LoadingSkeleton label="Loading the patient profile." />}
      {patient.isError && <LoadError error={patient.error} />}
      {patient.isSuccess && (
        <PatientProfileContent
          key={patient.data.id}
          orgId={orgId}
          clinic={clinic}
          patient={patient.data}
        />
      )}
    </>
  );
}

export function PatientProfile({ patientId }: { patientId: string }) {
  const { membership, roles, user } = useClinic();
  if (user.isPlatformAdmin || !hasPermission(roles, 'patient.demographics')) return <Unavailable />;
  return (
    <Profile
      orgId={membership.organizationId}
      clinic={clinicPath(membership.organizationSlug)}
      patientId={patientId}
    />
  );
}
