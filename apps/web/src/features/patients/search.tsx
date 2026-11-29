'use client';

import { displayName, patientDateOfBirth } from '@clinik/shared';
import Link from 'next/link';
import { useId, useState } from 'react';
import { useHydrated } from '@/components/auth/use-hydrated';
import { Button } from '@/components/ui/button';
import { useOrganization } from '@/features/m1/clinic-data';
import { hasPermission } from '@/features/m1/permissions';
import { clinicPath, useClinic } from '@/features/m1/shell';
import {
  Heading,
  LoadError,
  LoadMore,
  Notice,
  PermissionDenied,
  textField,
} from '@/features/m1/ui';
import { clinicToday } from './demographics';
import { usePatientSearch, type Patient, type SearchFilters } from './patient-data';

const statuses = ['active', 'inactive', 'deceased'] as const;
const verifications = ['pending', 'verified'] as const;

export function patientHref(clinic: string, id: string): string {
  return `${clinic}/patients/${encodeURIComponent(id)}`;
}

export function patientName({ firstName, lastName }: Pick<Patient, 'firstName' | 'lastName'>) {
  return `${firstName} ${lastName}`;
}

export function RegistryBadge({ value }: { value: string }) {
  return (
    <span className="registry-badge" data-state={value}>
      {value}
    </span>
  );
}

function readFilters(data: FormData, today: string, activeOnly: boolean): SearchFilters | string {
  const q = textField(data, 'q');
  const dob = textField(data, 'dob');
  const query = displayName
    .refine((value) => value.length <= 200)
    .optional()
    .safeParse(q || undefined);
  const date = patientDateOfBirth(today)
    .optional()
    .safeParse(dob || undefined);
  if (!query.success) return 'Enter a valid name or medical record number.';
  if (!date.success) return 'Enter a valid date of birth between 1900 and today.';
  return {
    q: query.data,
    dob: date.data,
    verification: verifications.find((value) => value === data.get('verification')),
    status: activeOnly ? 'active' : statuses.find((value) => value === data.get('status')),
  };
}

export function PatientSearch({
  orgId,
  clinic,
  picker,
  disabled = false,
}: {
  orgId: string;
  clinic: string;
  disabled?: boolean;
  picker?: {
    excludedId: string;
    selectedId: string | undefined;
    onSelect: (patient: Patient) => void;
  };
}) {
  const searchId = useId();
  const hydrated = useHydrated();
  const org = useOrganization(orgId);
  const timeZone = org.data?.defaultTimezone;
  const [submission, setSubmission] = useState<{ filters: SearchFilters; revision: number }>();
  const [validation, setValidation] = useState<string>();
  // Search criteria stay with this form. The query cache key contains only its instance and revision.
  const search = usePatientSearch(
    orgId,
    `${searchId}:${submission?.revision ?? 0}`,
    submission?.filters ?? null,
  );
  const patients =
    search.data?.pages.flatMap(({ items }) =>
      items.filter(({ id }) => id !== picker?.excludedId),
    ) ?? [];

  return (
    <>
      <form
        className="m1-inline-form"
        method="post"
        autoComplete="off"
        aria-label={picker ? 'Find an existing patient' : 'Patient search'}
        onSubmit={(event) => {
          event.preventDefault();
          if (!hydrated || !timeZone || disabled) return;
          const filters = readFilters(
            new FormData(event.currentTarget),
            clinicToday(timeZone),
            Boolean(picker),
          );
          if (typeof filters === 'string') {
            setValidation(filters);
            return;
          }
          setValidation(undefined);
          setSubmission((previous) => ({ filters, revision: (previous?.revision ?? 0) + 1 }));
        }}
      >
        <label className="m1-field">
          Name or MRN
          <input name="q" maxLength={200} autoComplete="off" disabled={disabled} />
        </label>
        <label className="m1-field">
          Date of birth
          <input
            name="dob"
            type="date"
            min="1900-01-01"
            max={timeZone && clinicToday(timeZone)}
            disabled={disabled}
          />
        </label>
        {!picker && (
          <>
            <label className="m1-field">
              Verification
              <select name="verification" disabled={disabled}>
                <option value="">Any verification</option>
                {verifications.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
            <label className="m1-field">
              Status
              <select name="status" disabled={disabled}>
                <option value="">Any status</option>
                {statuses.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
          </>
        )}
        <Button type="submit" disabled={!hydrated || !timeZone || disabled}>
          Search
        </Button>
      </form>
      {validation && <Notice alert>{validation}</Notice>}
      {org.isError && <LoadError error={org.error} />}
      {submission && search.isPending && <Notice>Searching patients…</Notice>}
      {search.isError && !search.isFetchNextPageError && <LoadError error={search.error} />}
      {search.data && (!search.isError || search.isFetchNextPageError) && (
        <>
          {patients.length > 0 ? (
            <div className="m1-table-region">
              <table className="m1-table" aria-label="Patient search results">
                <thead>
                  <tr>
                    <th scope="col">MRN</th>
                    <th scope="col">Name</th>
                    <th scope="col">Date of birth</th>
                    <th scope="col">Status</th>
                    <th scope="col">Verification</th>
                    {picker && <th scope="col">Selection</th>}
                  </tr>
                </thead>
                <tbody>
                  {patients.map((patient) => (
                    <tr key={patient.id}>
                      <th scope="row">
                        {picker ? (
                          patient.mrn
                        ) : (
                          <Link prefetch={false} href={patientHref(clinic, patient.id)}>
                            {patient.mrn}
                          </Link>
                        )}
                      </th>
                      <td>{patientName(patient)}</td>
                      <td>{patient.dateOfBirth}</td>
                      <td>
                        <RegistryBadge value={patient.status} />
                      </td>
                      <td>
                        <RegistryBadge value={patient.verificationStatus} />
                      </td>
                      {picker && (
                        <td>
                          <Button
                            type="button"
                            tone="quiet"
                            aria-label={`Select ${patient.mrn}`}
                            aria-pressed={picker.selectedId === patient.id}
                            disabled={disabled}
                            onClick={() => picker.onSelect(patient)}
                          >
                            {picker.selectedId === patient.id ? 'Selected' : 'Select'}
                          </Button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="m1-empty">No matching patients.</p>
          )}
          {search.hasNextPage && (
            <LoadMore
              load={() => void search.fetchNextPage()}
              busy={disabled || search.isFetching}
              error={search.isFetchNextPageError ? search.error : null}
            />
          )}
        </>
      )}
    </>
  );
}

export function Patients() {
  const { membership, roles, user } = useClinic();
  if (user.isPlatformAdmin || !hasPermission(roles, 'patient.demographics'))
    return <PermissionDenied />;
  const clinic = clinicPath(membership.organizationSlug);
  return (
    <>
      <Heading
        title="Patients"
        actions={
          <Link className="button button--primary" href={`${clinic}/patients/new`}>
            Register patient
          </Link>
        }
      />
      <PatientSearch
        key={membership.organizationId}
        orgId={membership.organizationId}
        clinic={clinic}
      />
    </>
  );
}
