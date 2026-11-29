'use client';

import {
  displayName,
  patientDateOfBirth,
  patientEmail,
  patientPhone,
  sexAtBirth,
} from '@clinik/shared';
import { Fragment, useId, type ReactNode } from 'react';
import { useBranches, useOrganization } from '@/features/m1/clinic-data';
import { LoadError, Notice, textField } from '@/features/m1/ui';
import type { Demographics } from './patient-data';

const optionalFields = [
  ['gender', 'Gender', 'text'],
  ['email', 'Email', 'email'],
  ['phone', 'Phone (+ country code)', 'tel'],
  ['addressLine1', 'Address line 1', 'text'],
  ['addressLine2', 'Address line 2', 'text'],
  ['city', 'City', 'text'],
  ['region', 'State or region', 'text'],
  ['postalCode', 'Postal code', 'text'],
  ['country', 'Country code', 'text'],
] as const;

export function clinicToday(timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone,
    calendar: 'iso8601',
    numberingSystem: 'latn',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const { year, month, day } = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${year}-${month}-${day}`;
}

type DemographicsField = keyof Demographics;
export type DemographicsErrors = Partial<Record<DemographicsField, string>>;

export function readDemographics(
  data: FormData,
  today: string,
): Demographics | { errors: DemographicsErrors } {
  const errors: DemographicsErrors = {};
  function read<T>(
    field: DemographicsField,
    result: { success: true; data: T } | { success: false },
    message: string,
  ): T | undefined {
    if (result.success) return result.data;
    errors[field] = message;
    return undefined;
  }

  const name = displayName.refine((value) => value.length <= 100);
  const firstName = read(
    'firstName',
    name.safeParse(textField(data, 'firstName')),
    'Enter a valid first name.',
  );
  const lastName = read(
    'lastName',
    name.safeParse(textField(data, 'lastName')),
    'Enter a valid last name.',
  );
  const dateOfBirth = read(
    'dateOfBirth',
    patientDateOfBirth(today).safeParse(textField(data, 'dateOfBirth')),
    'Enter a valid date of birth between 1900 and today.',
  );
  const fields = Object.fromEntries(
    optionalFields.map(([key]) => [key, textField(data, key) || null]),
  );
  const email = read(
    'email',
    patientEmail.nullable().safeParse(fields.email),
    'Enter a valid email address.',
  );
  const phone = read(
    'phone',
    patientPhone.nullable().safeParse(fields.phone),
    'Enter a phone number with its country code, such as +12025550101.',
  );
  const country = fields.country;
  if (country && !/^[a-z]{2}$/i.test(country)) errors.country = 'Enter a two-letter country code.';
  const sex = read(
    'sexAtBirth',
    sexAtBirth.nullable().safeParse(textField(data, 'sexAtBirth') || null),
    'Choose a valid sex at birth.',
  );
  for (const [key, , type] of optionalFields) {
    if (type === 'text' && key !== 'country' && (fields[key]?.length ?? 0) > 200) {
      errors[key] = 'Use 200 characters or fewer.';
    }
  }
  if (
    firstName === undefined ||
    lastName === undefined ||
    dateOfBirth === undefined ||
    Object.keys(errors).length > 0
  ) {
    return { errors };
  }

  return {
    ...fields,
    firstName,
    lastName,
    dateOfBirth,
    sexAtBirth: sex ?? null,
    email: email ?? null,
    phone: phone ?? null,
    country: country?.toUpperCase() ?? null,
    preferredBranchId: textField(data, 'preferredBranchId') || null,
  };
}

export function useDemographicsOptions(orgId: string) {
  const org = useOrganization(orgId);
  const branches = useBranches(orgId);
  return {
    branches: branches.data ?? [],
    timeZone: org.data?.defaultTimezone,
    error: org.error ?? branches.error,
    loading: org.isPending || branches.isPending,
  };
}

export function DemographicsFields({
  patient,
  branches,
  today,
  errors,
}: {
  patient?: Demographics;
  branches: readonly { id: string; name: string; status: string }[];
  today: string;
  errors?: DemographicsErrors;
}) {
  const formId = useId();
  function field(
    name: DemographicsField,
    label: string,
    control: (props: {
      id: string;
      name: DemographicsField;
      'aria-invalid'?: true;
      'aria-describedby'?: string;
    }) => ReactNode,
  ) {
    const id = `${formId}-${name}`;
    const error = errors?.[name];
    const errorId = error ? `${id}-error` : undefined;
    return (
      <div className="m1-field" key={name}>
        <label htmlFor={id}>{label}</label>
        {control({
          id,
          name,
          'aria-invalid': error ? true : undefined,
          'aria-describedby': errorId,
        })}
        {error && (
          <span id={errorId} className="registry-field-error" role="alert">
            {error}
          </span>
        )}
      </div>
    );
  }
  return (
    <div className="registry-fields">
      {field('firstName', 'First name', (props) => (
        <input {...props} required maxLength={100} defaultValue={patient?.firstName} />
      ))}
      {field('lastName', 'Last name', (props) => (
        <input {...props} required maxLength={100} defaultValue={patient?.lastName} />
      ))}
      {field('dateOfBirth', 'Date of birth', (props) => (
        <input
          {...props}
          type="date"
          required
          min="1900-01-01"
          max={today}
          defaultValue={patient?.dateOfBirth}
        />
      ))}
      {field('sexAtBirth', 'Sex at birth', (props) => (
        <select {...props} defaultValue={patient?.sexAtBirth ?? ''}>
          <option value="">Not recorded</option>
          {sexAtBirth.options.map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </select>
      ))}
      {optionalFields.map(([key, label, type]) =>
        field(key, label, (props) => (
          <input
            {...props}
            type={type}
            maxLength={key === 'country' ? 2 : key === 'email' ? 254 : key === 'phone' ? 16 : 200}
            defaultValue={patient?.[key] ?? ''}
          />
        )),
      )}
      {field('preferredBranchId', 'Preferred branch', (props) => (
        <select {...props} defaultValue={patient?.preferredBranchId ?? ''}>
          <option value="">None</option>
          {branches
            .filter(({ id, status }) => status === 'active' || id === patient?.preferredBranchId)
            .map(({ id, name, status }) => (
              <option key={id} value={id} disabled={status !== 'active'}>
                {name}
                {status !== 'active' ? ' (inactive)' : ''}
              </option>
            ))}
        </select>
      ))}
    </div>
  );
}

export function DemographicsDetails({ patient, orgId }: { patient: Demographics; orgId: string }) {
  const branches = useBranches(orgId, Boolean(patient.preferredBranchId));
  const branch = branches.data?.find(({ id }) => id === patient.preferredBranchId);
  return (
    <>
      {branches.isError && <LoadError error={branches.error} />}
      <dl className="registry-details">
        <dt>Date of birth</dt>
        <dd>{patient.dateOfBirth}</dd>
        <dt>Sex at birth</dt>
        <dd>{patient.sexAtBirth ?? '—'}</dd>
        {optionalFields.map(([key, label]) => (
          <Fragment key={key}>
            <dt>{label}</dt>
            <dd>{patient[key] ?? '—'}</dd>
          </Fragment>
        ))}
        <dt>Preferred branch</dt>
        <dd>
          {branch?.name ?? (patient.preferredBranchId && branches.isPending ? 'Loading…' : '—')}
        </dd>
      </dl>
    </>
  );
}

export function DemographicsOptionsStatus({
  error,
  loading,
}: {
  error: unknown;
  loading: boolean;
}) {
  if (error) return <LoadError error={error} />;
  return loading ? <Notice>Loading clinic details…</Notice> : null;
}
