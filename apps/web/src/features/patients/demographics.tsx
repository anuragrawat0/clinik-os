'use client';

import {
  displayName,
  normalizePhone,
  patientDateOfBirth,
  patientEmail,
  patientPhone,
  sexAtBirth,
} from '@clinik/shared';
import { Fragment, useState } from 'react';
import { Combobox } from '@/components/ui/combobox';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { useBranches, useOrganization } from '@/features/m1/clinic-data';
import { ReadError, textField } from '@/features/m1/ui';
import { problemMessage } from '@/lib/api-client/problems';
import {
  countryOptions,
  dialCodes,
  genderOptions,
  indianRegions,
  otherGender,
  splitPhone,
} from './demographic-options';
import type { Demographics } from './patient-data';

const optionalFields = [
  ['email', 'Email', 'email'],
  ['addressLine1', 'Address line 1', 'text'],
  ['addressLine2', 'Address line 2', 'text'],
  ['city', 'City', 'text'],
  ['postalCode', 'Postal code', 'text'],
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
export type DemographicsErrors = Partial<Record<DemographicsField | 'dialCode', string>>;

export function readDemographics(
  data: FormData,
  today: string,
): Demographics | { errors: DemographicsErrors } {
  const errors: DemographicsErrors = {};
  function read<T>(
    field: DemographicsField,
    result: { success: true; data: T } | { success: false },
    code: string,
  ): T | undefined {
    if (result.success) return result.data;
    errors[field] = problemMessage({ code });
    return undefined;
  }

  const name = displayName.refine((value) => value.length <= 100);
  const firstName = read(
    'firstName',
    name.safeParse(textField(data, 'firstName')),
    'INVALID_PATIENT_FIRST_NAME',
  );
  const lastName = read(
    'lastName',
    name.safeParse(textField(data, 'lastName')),
    'INVALID_PATIENT_LAST_NAME',
  );
  const dateOfBirth = read(
    'dateOfBirth',
    patientDateOfBirth(today).safeParse(textField(data, 'dateOfBirth')),
    'INVALID_PATIENT_BIRTH_DATE',
  );
  const fields = Object.fromEntries(
    optionalFields.map(([key]) => [key, textField(data, key) || null]),
  );
  const email = read(
    'email',
    patientEmail.nullable().safeParse(fields.email),
    'INVALID_PATIENT_EMAIL',
  );
  const nationalNumber = textField(data, 'phone');
  const dialCode = textField(data, 'dialCode');
  const invalidDialCode = Boolean(nationalNumber || dialCode) && !dialCodes.includes(dialCode);
  const compact = normalizePhone(nationalNumber);
  // A complete international number can also arrive via paste or autofill.
  const international = compact.startsWith('+');
  const phoneValue = international ? compact : nationalNumber ? `${dialCode}${compact}` : null;
  const unknownPrefix = international && !splitPhone(compact).dialCode;
  const phone = read(
    'phone',
    patientPhone.nullable().safeParse(invalidDialCode || unknownPrefix ? undefined : phoneValue),
    'INVALID_PATIENT_PHONE',
  );
  const country = textField(data, 'country').toUpperCase();
  if (country && !/^[A-Z]{2}$/.test(country)) {
    errors.country = problemMessage({ code: 'INVALID_PATIENT_COUNTRY' });
  }
  const region = textField(data, 'region');
  const genderChoice = textField(data, 'gender');
  const gender = genderChoice === otherGender ? textField(data, 'otherGender') : genderChoice;
  if (genderChoice === otherGender && !gender) {
    errors.gender = problemMessage({ code: 'PATIENT_GENDER_REQUIRED' });
  }
  const sex = read(
    'sexAtBirth',
    sexAtBirth.nullable().safeParse(textField(data, 'sexAtBirth') || null),
    'INVALID_SEX_AT_BIRTH',
  );
  for (const [key, value] of Object.entries({ ...fields, email: null, gender, region })) {
    if ((value?.length ?? 0) > 200) {
      errors[key as DemographicsField] = problemMessage({ code: 'PATIENT_TEXT_TOO_LONG' });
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
    country: country || null,
    region: region || null,
    gender: gender || null,
    preferredBranchId: textField(data, 'preferredBranchId') || null,
  };
}

export function readDemographicsForm(
  data: FormData,
  today: string,
): Demographics | { errors: DemographicsErrors } {
  const result = readDemographics(data, today);
  // The payload has one phone field, while the form has separate controls for its parts.
  if (
    'errors' in result &&
    result.errors.phone &&
    !dialCodes.includes(textField(data, 'dialCode'))
  ) {
    const { phone, ...errors } = result.errors;
    return { errors: { ...errors, dialCode: phone } };
  }
  return result;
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

function PhoneFields({ phone, errors }: { phone?: string | null; errors?: DemographicsErrors }) {
  const initial = splitPhone(phone);
  const [dialCode, setDialCode] = useState(initial.dialCode);
  const [nationalNumber, setNationalNumber] = useState(initial.nationalNumber);
  const invalidDialCode = !dialCodes.includes(dialCode);
  const unrecognizedStoredNumber = !initial.dialCode && nationalNumber === initial.nationalNumber;
  const reenter = unrecognizedStoredNumber
    ? problemMessage({ code: 'UNRECOGNIZED_STORED_PHONE' })
    : undefined;

  return (
    <div className="grid min-w-0 grid-cols-[6rem_minmax(0,1fr)] items-start gap-2">
      <FormField
        label="Dial code"
        error={(invalidDialCode ? reenter : undefined) ?? errors?.dialCode}
      >
        {(props) => (
          <Select
            {...props}
            name="dialCode"
            value={dialCode}
            onChange={(event) => setDialCode(event.target.value)}
          >
            {!initial.dialCode && (
              <option value="" disabled>
                Select a code
              </option>
            )}
            {dialCodes.map((code) => (
              <option key={code}>{code}</option>
            ))}
          </Select>
        )}
      </FormField>
      <FormField
        label="Phone number"
        error={(invalidDialCode ? undefined : reenter) ?? errors?.phone}
      >
        {(props) => (
          <Input
            {...props}
            name="phone"
            type="tel"
            inputMode="tel"
            value={nationalNumber}
            onChange={(event) => setNationalNumber(event.target.value)}
            onBlur={() => {
              const parsed = patientPhone.safeParse(normalizePhone(nationalNumber));
              if (!parsed.success) return;
              const parts = splitPhone(parsed.data);
              if (parts.dialCode) {
                setDialCode(parts.dialCode);
                setNationalNumber(parts.nationalNumber);
              }
            }}
          />
        )}
      </FormField>
    </div>
  );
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
  const storedGender = patient?.gender ?? '';
  const initialGender = genderOptions.some((option) => option === storedGender)
    ? storedGender
    : storedGender && otherGender;
  const storedCountry = patient?.country?.toUpperCase() ?? '';
  const [gender, setGender] = useState(initialGender);
  const [country, setCountry] = useState(storedCountry);
  const [indianRegion, setIndianRegion] = useState(
    storedCountry === 'IN' ? (patient?.region ?? '') : '',
  );
  const [otherRegion, setOtherRegion] = useState(
    storedCountry === 'IN' ? '' : (patient?.region ?? ''),
  );
  const countries = countryOptions.some(({ value }) => value === storedCountry)
    ? countryOptions
    : [...countryOptions, { value: storedCountry, label: storedCountry }];
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <FormField label="First name" error={errors?.firstName}>
        {(props) => (
          <Input
            {...props}
            name="firstName"
            required
            maxLength={100}
            defaultValue={patient?.firstName}
          />
        )}
      </FormField>
      <FormField label="Last name" error={errors?.lastName}>
        {(props) => (
          <Input
            {...props}
            name="lastName"
            required
            maxLength={100}
            defaultValue={patient?.lastName}
          />
        )}
      </FormField>
      <FormField label="Date of birth" error={errors?.dateOfBirth}>
        {(props) => (
          <Input
            {...props}
            name="dateOfBirth"
            type="date"
            required
            min="1900-01-01"
            max={today}
            defaultValue={patient?.dateOfBirth}
          />
        )}
      </FormField>
      <FormField label="Sex at birth" error={errors?.sexAtBirth}>
        {(props) => (
          <Select {...props} name="sexAtBirth" defaultValue={patient?.sexAtBirth ?? ''}>
            <option value="">Not recorded</option>
            {sexAtBirth.options.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </Select>
        )}
      </FormField>
      <FormField label="Gender" error={gender === otherGender ? undefined : errors?.gender}>
        {(props) => (
          <Select
            {...props}
            name="gender"
            value={gender}
            onChange={(event) => setGender(event.target.value)}
          >
            <option value="">Not recorded</option>
            {[...genderOptions, otherGender].map((value) => (
              <option key={value}>{value}</option>
            ))}
          </Select>
        )}
      </FormField>
      {gender === otherGender && (
        <FormField label="Specify gender" error={errors?.gender}>
          {(props) => (
            <Input
              {...props}
              name="otherGender"
              required
              maxLength={200}
              defaultValue={initialGender === otherGender ? storedGender : ''}
            />
          )}
        </FormField>
      )}
      <PhoneFields phone={patient?.phone} errors={errors} />
      {optionalFields.map(([key, label, type]) => (
        <FormField key={key} label={label} error={errors?.[key]}>
          {(props) => (
            <Input
              {...props}
              name={key}
              type={type}
              maxLength={type === 'email' ? 254 : 200}
              defaultValue={patient?.[key] ?? ''}
            />
          )}
        </FormField>
      ))}
      <FormField label="Country" error={errors?.country}>
        {(props) => (
          <Combobox
            {...props}
            name="country"
            options={countries}
            value={country}
            onValueChange={setCountry}
            placeholder="Choose a country"
            searchLabel="Search countries"
          />
        )}
      </FormField>
      <FormField label="State or region" error={errors?.region}>
        {(props) =>
          country === 'IN' ? (
            <Select
              {...props}
              name="region"
              value={indianRegion}
              onChange={(event) => setIndianRegion(event.target.value)}
            >
              <option value="">Choose a state or union territory</option>
              {indianRegion && !indianRegions.includes(indianRegion) && (
                <option>{indianRegion}</option>
              )}
              {indianRegions.map((value) => (
                <option key={value}>{value}</option>
              ))}
            </Select>
          ) : (
            <Input
              {...props}
              name="region"
              maxLength={200}
              value={otherRegion}
              onChange={(event) => setOtherRegion(event.target.value)}
            />
          )
        }
      </FormField>
      <FormField label="Preferred branch">
        {(props) => (
          <Select
            {...props}
            name="preferredBranchId"
            defaultValue={patient?.preferredBranchId ?? ''}
          >
            <option value="">None</option>
            {branches
              .filter(({ id, status }) => status === 'active' || id === patient?.preferredBranchId)
              .map(({ id, name, status }) => (
                <option key={id} value={id} disabled={status !== 'active'}>
                  {name}
                  {status !== 'active' ? ' (inactive)' : ''}
                </option>
              ))}
          </Select>
        )}
      </FormField>
    </div>
  );
}

export function DemographicsDetails({ patient, orgId }: { patient: Demographics; orgId: string }) {
  const branches = useBranches(orgId, Boolean(patient.preferredBranchId));
  const branch = branches.data?.find(({ id }) => id === patient.preferredBranchId);
  return (
    <>
      {branches.isError && <ReadError error={branches.error} />}
      <dl className="grid grid-cols-[minmax(6rem,1fr)_minmax(0,2fr)] gap-x-4 gap-y-2 text-sm [&_dd]:m-0 [&_dd]:wrap-anywhere [&_dt]:text-muted-foreground">
        <dt>Date of birth</dt>
        <dd>{patient.dateOfBirth}</dd>
        <dt>Sex at birth</dt>
        <dd>{patient.sexAtBirth ?? '—'}</dd>
        <dt>Gender</dt>
        <dd>{patient.gender ?? '—'}</dd>
        <dt>Phone number</dt>
        <dd>{patient.phone ?? '—'}</dd>
        {optionalFields.map(([key, label]) => (
          <Fragment key={key}>
            <dt>{label}</dt>
            <dd>{patient[key] ?? '—'}</dd>
          </Fragment>
        ))}
        <dt>Country</dt>
        <dd>
          {countryOptions.find(({ value }) => value === patient.country)?.label ??
            patient.country ??
            '—'}
        </dd>
        <dt>State or region</dt>
        <dd>{patient.region ?? '—'}</dd>
        <dt>Preferred branch</dt>
        <dd>
          {patient.preferredBranchId && branches.isPending ? (
            <LoadingSkeleton label="Loading the preferred branch." rows={1} />
          ) : (
            (branch?.name ?? '—')
          )}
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
  if (error) return <ReadError error={error} />;
  return loading ? <LoadingSkeleton label="Loading clinic details." /> : null;
}
