'use client';

import { displayName, patientDateOfBirth } from '@clinik/shared';
import Link from 'next/link';
import { useId, useState } from 'react';
import { useHydrated } from '@/components/auth/use-hydrated';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { rowLink, Table, TableCell, TableHead, TableRow } from '@/components/ui/table';
import { useOrganization } from '@/features/m1/clinic-data';
import { hasPermission } from '@/features/m1/permissions';
import { KeptRows } from '@/features/m1/kept-rows';
import { useRowScope } from '@/features/m1/row-scope';
import { clinicPath, useClinic } from '@/features/m1/shell';
import {
  Empty,
  Heading,
  LoadMore,
  Notice,
  ReadError,
  Unavailable,
  textField,
} from '@/features/m1/ui';
import { isProblem, problemMessage } from '@/lib/api-client/problems';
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
  const tone =
    value === 'active' || value === 'verified' || value === 'primary'
      ? 'positive'
      : value === 'inactive' || value === 'deceased'
        ? 'negative'
        : 'neutral';
  return (
    <Badge tone={tone} data-state={value} className="capitalize">
      {value}
    </Badge>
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
  if (!query.success) return problemMessage({ code: 'INVALID_PATIENT_SEARCH' });
  if (!date.success) return problemMessage({ code: 'INVALID_PATIENT_BIRTH_DATE' });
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
    submission?.filters ?? (picker ? null : {}),
  );
  const scope = useRowScope(picker?.excludedId ?? '');
  const patients =
    search.data?.pages.flatMap(({ items }) =>
      items.filter(({ id }) => id !== picker?.excludedId),
    ) ?? [];

  if (!picker && isProblem(search.error, 'FORBIDDEN')) return <Unavailable />;
  return (
    <>
      {!picker && (
        <Heading
          title="Patients"
          actions={
            <Button asChild>
              <Link href={`${clinic}/patients/new`}>Register patient</Link>
            </Button>
          }
        />
      )}
      <Card className={picker ? 'rounded-none p-0 sm:p-0' : 'mb-4'}>
        <form
          className="flex flex-wrap items-end gap-3 [&>div]:min-w-36 [&>div]:flex-1"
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
          <FormField label="Name or MRN">
            {(props) => (
              <Input {...props} name="q" maxLength={200} autoComplete="off" disabled={disabled} />
            )}
          </FormField>
          <FormField label="Date of birth">
            {(props) => (
              <Input
                {...props}
                name="dob"
                type="date"
                min="1900-01-01"
                max={timeZone && clinicToday(timeZone)}
                disabled={disabled}
              />
            )}
          </FormField>
          {!picker && (
            <>
              <FormField label="Verification">
                {(props) => (
                  <Select {...props} name="verification" disabled={disabled}>
                    <option value="">Any verification</option>
                    {verifications.map((value) => (
                      <option key={value}>{value}</option>
                    ))}
                  </Select>
                )}
              </FormField>
              <FormField label="Status">
                {(props) => (
                  <Select {...props} name="status" disabled={disabled}>
                    <option value="">Any status</option>
                    {statuses.map((value) => (
                      <option key={value}>{value}</option>
                    ))}
                  </Select>
                )}
              </FormField>
            </>
          )}
          <Button type="submit" disabled={!hydrated || !timeZone || disabled}>
            Search
          </Button>
        </form>
        {validation && <Notice alert>{validation}</Notice>}
        {org.isError && <ReadError error={org.error} />}
      </Card>
      <KeptRows scope={scope} queries={[search]} loading="Searching patients.">
        {search.data && (!search.isError || search.isFetchNextPageError) && (
          <>
            {patients.length > 0 ? (
              <Table stack flush={Boolean(picker)} aria-label="Patient search results">
                <thead>
                  <TableRow>
                    <TableHead scope="col">MRN</TableHead>
                    <TableHead scope="col">Name</TableHead>
                    <TableHead scope="col">Date of birth</TableHead>
                    <TableHead scope="col">Status</TableHead>
                    <TableHead scope="col">Verification</TableHead>
                    {picker && <TableHead scope="col">Selection</TableHead>}
                  </TableRow>
                </thead>
                <tbody>
                  {patients.map((patient) => (
                    <TableRow key={patient.id}>
                      <TableHead scope="row" place="title">
                        {picker ? (
                          patient.mrn
                        ) : (
                          <Link
                            className={rowLink}
                            prefetch={false}
                            href={patientHref(clinic, patient.id)}
                          >
                            {patient.mrn}
                          </Link>
                        )}
                      </TableHead>
                      <TableCell place="detail">{patientName(patient)}</TableCell>
                      <TableCell label="Date of birth">{patient.dateOfBirth}</TableCell>
                      <TableCell place={picker ? undefined : 'value'}>
                        <RegistryBadge value={patient.status} />
                      </TableCell>
                      <TableCell place="status">
                        <RegistryBadge value={patient.verificationStatus} />
                      </TableCell>
                      {picker && (
                        <TableCell place="value">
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
                        </TableCell>
                      )}
                    </TableRow>
                  ))}
                </tbody>
              </Table>
            ) : search.isSuccess ? (
              <Empty>No matching patients.</Empty>
            ) : null}
            {search.hasNextPage && (
              <LoadMore
                load={() => void search.fetchNextPage()}
                busy={disabled || search.isFetching}
                error={search.isFetchNextPageError ? search.error : null}
              />
            )}
          </>
        )}
      </KeptRows>
    </>
  );
}

export function Patients() {
  const { membership, roles, user } = useClinic();
  if (user.isPlatformAdmin || !hasPermission(roles, 'patient.demographics')) return <Unavailable />;
  const clinic = clinicPath(membership.organizationSlug);
  return (
    <PatientSearch
      key={membership.organizationId}
      orgId={membership.organizationId}
      clinic={clinic}
    />
  );
}
