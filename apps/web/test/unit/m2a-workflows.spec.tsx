import type { RoleScope } from '@clinik/shared';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DoctorProfile } from '@/features/doctors/profile';
import { clinicNavigation } from '@/features/m1/permissions';
import { DeactivatePatientDialog } from '@/features/patients/disposition';
import type { DuplicateMatch, Patient } from '@/features/patients/patient-data';
import { PatientProfile } from '@/features/patients/profile';
import { RegistrationForm } from '@/features/patients/registration';
import { PatientSearch } from '@/features/patients/search';
import { VerificationQueue } from '@/features/patients/verification-queue';

type HostProps = {
  children?: unknown;
  'aria-label'?: string;
  onClick?: () => void;
  onChange?: (event: { target: { value: string } }) => void;
  onSubmit?: (event: { preventDefault: () => void; currentTarget: FormData }) => void;
};
type Page = { nextCursor: string | null };
type InfiniteOptions = {
  queryKey: readonly unknown[];
  enabled?: boolean;
  queryFn: (context: { pageParam?: string; signal: AbortSignal }) => Promise<Page>;
  getNextPageParam: (page: Page) => string | undefined;
};
type MutationOptions = {
  mutationFn: (body: unknown) => Promise<unknown>;
  onSuccess?: (data: unknown) => unknown;
  onError?: (error: unknown) => unknown;
};

const ui = vi.hoisted(() => ({
  roles: [] as RoleScope[],
  userId: 'other-user',
  hosts: [] as { tag: string; props: HostProps }[],
  states: [] as unknown[],
  stateIndex: 0,
  effects: [] as (() => void | (() => void))[],
  queries: [] as InfiniteOptions[],
  pages: new Map<string, Page[]>(),
  records: new Map<string, unknown>(),
  fetch: vi.fn<(request: Request) => Promise<Response>>(),
  push: vi.fn(),
  replace: vi.fn(),
  invalidateQueries: vi.fn(),
  mutations: [] as Promise<unknown>[],
}));

// The unit runner has no DOM. Capture the actual event handlers and replay state
// on the next server render, while sending requests through openapi-fetch.
vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>();
  return {
    ...react,
    useState: (initial?: unknown) => {
      const index = ui.stateIndex++;
      if (!(index in ui.states)) ui.states[index] = initial;
      return [
        ui.states[index],
        (update: unknown) => {
          ui.states[index] = typeof update === 'function' ? update(ui.states[index]) : update;
        },
      ];
    },
    useEffect: (effect: () => void | (() => void)) => ui.effects.push(effect),
  };
});

vi.mock('react/jsx-dev-runtime', async (importOriginal) => {
  const runtime = await importOriginal<typeof import('react/jsx-dev-runtime')>();
  const jsxDEV: typeof runtime.jsxDEV = (...args) => {
    const [tag, props] = args;
    if (typeof tag === 'string') ui.hosts.push({ tag, props: props as HostProps });
    return runtime.jsxDEV(...args);
  };
  return { ...runtime, jsxDEV };
});

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: ui.push, replace: ui.replace }) }));
vi.mock('@/components/auth/use-hydrated', () => ({ useHydrated: () => true }));
vi.mock('@/features/m1/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/m1/ui')>()),
  Dialog: (await import('./m2a-static-dialog')).StaticDialog,
}));
vi.mock('@/features/m1/shell', () => ({
  clinicPath: (slug: string) => `/o/${slug}`,
  useClinic: () => ({
    membership: { organizationId: 'test-org', organizationSlug: 'test-clinic' },
    roles: ui.roles,
    user: { id: ui.userId, isPlatformAdmin: false },
  }),
}));
vi.mock('@/lib/api-client/client', async () => {
  const { default: createClient } = await import('openapi-fetch');
  return { apiClient: createClient({ baseUrl: 'https://test.invalid', fetch: ui.fetch }) };
});
vi.mock('@tanstack/react-query', () => ({
  useQuery: ({ queryKey, enabled }: { queryKey: readonly string[]; enabled?: boolean }) => {
    const data = enabled === false ? undefined : ui.records.get(queryKey[2] ?? '');
    return { data, isPending: data === undefined, isSuccess: data !== undefined };
  },
  useInfiniteQuery: (options: InfiniteOptions) => {
    ui.queries.push(options);
    const pages = ui.pages.get(String(options.queryKey[3]));
    return { data: pages && { pages }, isPending: !pages, isSuccess: Boolean(pages) };
  },
  useQueryClient: () => ({
    invalidateQueries: ui.invalidateQueries,
    getQueryData: vi.fn(),
    setQueryData: vi.fn(),
  }),
  useMutation: (options: MutationOptions) => ({
    reset: vi.fn(),
    isPending: false,
    mutateAsync: (body: unknown) => {
      const request = options.mutationFn(body).then(
        async (data) => {
          await options.onSuccess?.(data);
          return data;
        },
        async (error: unknown) => {
          await options.onError?.(error);
          throw error;
        },
      );
      ui.mutations.push(request);
      return request;
    },
  }),
}));

const orgId = 'test-org';
const clinic = '/o/test-clinic';
const branchId = 'test-branch';
const doctorId = 'test-doctor';
const doctorUser = 'test-doctor-user';
const patient: Patient = {
  id: '00000000-0000-4000-8000-000000000001',
  organizationId: orgId,
  mrn: 'MRN-000021',
  firstName: 'Synthetic',
  lastName: 'Orchid',
  dateOfBirth: '1992-02-14',
  email: 'orchid@example.test',
  phone: '+12025550101',
  status: 'active',
  verificationStatus: 'pending',
  sourceSystem: 'synthea',
  verifiedAt: null,
  verifiedBy: null,
  deceasedAt: null,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};
const match: DuplicateMatch = {
  id: '00000000-0000-4000-8000-000000000002',
  mrn: 'MRN-000022',
  firstName: patient.firstName,
  lastName: patient.lastName,
  dateOfBirth: patient.dateOfBirth,
  status: 'active',
  reasons: ['name', 'email'],
};
const inactiveMatch: DuplicateMatch = {
  ...match,
  id: '00000000-0000-4000-8000-000000000003',
  mrn: 'MRN-000023',
  status: 'inactive',
};

const roles = (...items: RoleScope['role'][]): RoleScope[] =>
  items.map((role) => ({ role, branchId }));

function render(screen: ReactElement) {
  ui.hosts.length = 0;
  ui.queries.length = 0;
  ui.effects.length = 0;
  ui.stateIndex = 0;
  return renderToStaticMarkup(screen);
}

function handler<K extends 'onClick' | 'onChange' | 'onSubmit'>(
  tag: string,
  key: K,
  label?: string,
): NonNullable<HostProps[K]> {
  const props = ui.hosts.find(
    ({ tag: name, props }) =>
      tag === name &&
      props[key] &&
      (label === undefined || [props['aria-label'], props.children].includes(label)),
  )?.props;
  if (!props?.[key]) throw new Error(`Missing ${key} for ${label ?? tag}`);
  return props[key] as NonNullable<HostProps[K]>;
}

function form(values: Record<string, string>) {
  const data = new FormData();
  for (const [field, value] of Object.entries(values)) data.set(field, value);
  return { preventDefault: vi.fn(), currentTarget: data };
}

function lastRequest() {
  const request = ui.fetch.mock.lastCall?.[0];
  if (!request) throw new Error('No request was sent');
  return request;
}

function lastMutation() {
  const mutation = ui.mutations.at(-1);
  if (!mutation) throw new Error('No mutation was started');
  return mutation;
}

function expectFieldError(markup: string, name: string, message: string) {
  const field = markup.match(new RegExp(`<input[^>]*name="${name}"[^>]*>`))?.[0];
  expect(field).toContain('aria-invalid="true"');
  const description = field?.match(/aria-describedby="([^"]+)"/)?.[1];
  expect(description).toBeDefined();
  const alert = markup.match(
    new RegExp(`<span id="${description}" role="alert"[^>]*>([^<]*)</span>`),
  )?.[1];
  expect(alert).toBe(message);
}

beforeEach(() => {
  ui.roles = roles('org_owner');
  ui.userId = 'other-user';
  ui.states.length = 0;
  ui.mutations.length = 0;
  ui.pages.clear();
  ui.records.clear();
  ui.records.set('settings', { defaultTimezone: 'Asia/Kolkata' });
  ui.records.set('branches', []);
  ui.records.set('patients', patient);
  ui.fetch.mockReset();
  ui.push.mockReset();
  ui.replace.mockReset();
  ui.invalidateQueries.mockReset();

  const NativeFormData = FormData;
  class UnitFormData extends NativeFormData {
    constructor(form?: FormData) {
      super();
      form?.forEach((value, name) => this.append(name, value));
    }
  }
  vi.stubGlobal('FormData', UnitFormData);
});

afterEach(() => vi.unstubAllGlobals());

describe('M2a patient workflows', () => {
  it('links each registration field to its own error without sending', () => {
    const screen = <RegistrationForm orgId={orgId} clinic={clinic} />;
    render(screen);
    handler(
      'form',
      'onSubmit',
      'Register patient',
    )(
      form({
        firstName: '',
        lastName: patient.lastName,
        dateOfBirth: '1800-02-14',
        email: 'invalid-email',
      }),
    );
    expect(ui.fetch).not.toHaveBeenCalled();
    const markup = render(screen);
    expectFieldError(markup, 'firstName', 'Enter a valid first name.');
    expectFieldError(markup, 'dateOfBirth', 'Enter a valid date of birth between 1900 and today.');
    expectFieldError(markup, 'email', 'Enter a valid email address.');
    const lastName = markup.match(/<input[^>]*name="lastName"[^>]*>/)?.[0];
    expect(lastName?.replace(/ class="[^"]*"/, '')).not.toContain('aria-invalid');
  });

  it('links a reversed policy period error to the end date without sending', () => {
    ui.pages.set('policies', [{ items: [], nextCursor: null } as Page]);
    const screen = <PatientProfile patientId={patient.id} />;
    render(screen);
    handler('button', 'onClick', 'Add policy')();
    render(screen);
    handler(
      'form',
      'onSubmit',
      'Add insurance policy',
    )(
      form({
        payerName: 'Synthetic Payer',
        memberId: 'MEM-1',
        validFrom: '2026-01-01',
        validTo: '2025-12-31',
      }),
    );
    expect(ui.fetch).not.toHaveBeenCalled();
    expectFieldError(render(screen), 'validTo', 'The end date must be on or after the start date.');
  });

  it('shows duplicate statuses and truncation, then acknowledges once on a double click', async () => {
    ui.fetch
      .mockResolvedValueOnce(
        Response.json(
          {
            code: 'POSSIBLE_DUPLICATE',
            matches: [match, inactiveMatch],
            truncated: true,
          },
          { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
        ),
      )
      .mockResolvedValueOnce(Response.json(patient, { status: 201 }));
    const screen = <RegistrationForm orgId={orgId} clinic={clinic} />;
    render(screen);
    handler(
      'form',
      'onSubmit',
      'Register patient',
    )(
      form({
        firstName: patient.firstName,
        lastName: patient.lastName,
        dateOfBirth: patient.dateOfBirth,
        email: patient.email!,
        dialCode: '+1',
        phone: '2025550101',
      }),
    );
    await lastMutation();
    const first = lastRequest();
    expect(first.method).toBe('POST');
    const original = await first.json();
    expect(original.acknowledgeDuplicates).toBe(false);
    const markup = render(screen);
    expect(markup).toContain('Possible duplicate patients');
    expect(markup).toContain(match.mrn);
    expect(markup).toContain(inactiveMatch.mrn);
    expect(markup).toContain('data-state="active">active');
    expect(markup).toContain('data-state="inactive">inactive');
    expect(markup).toContain('Matches on name, email');
    expect(markup).toContain('More possible matches exist — refine the details');
    expect(markup).toContain(`href="${clinic}/patients/${match.id}"`);
    const create = handler('button', 'onClick', 'Create anyway');
    create();
    create();
    await lastMutation();
    expect(ui.fetch).toHaveBeenCalledTimes(2);
    expect(lastRequest().method).toBe('POST');
    expect(lastRequest().url).toBe(first.url);
    expect(await lastRequest().json()).toEqual({ ...original, acknowledgeDuplicates: true });
    expect(ui.push).toHaveBeenCalledExactlyOnceWith(`${clinic}/patients/${patient.id}`);
  });

  it('marks a patient duplicate with only existingPatientId', async () => {
    ui.records.set('patients', { ...patient, cancellationVisits: [] });
    ui.pages.set('search', [{ items: [patient], nextCursor: null } as Page]);
    ui.pages.set('duplicates', [{ items: [match, inactiveMatch], nextCursor: null } as Page]);
    ui.fetch.mockResolvedValueOnce(Response.json({ ...patient, status: 'inactive' }));
    const screen = <VerificationQueue />;
    render(screen);
    handler('select', 'onChange')({ target: { value: match.id } });
    render(screen);
    handler('form', 'onSubmit')(form({}));
    await lastMutation();
    expect(ui.fetch).toHaveBeenCalledTimes(1);
    expect(lastRequest().method).toBe('POST');
    expect(lastRequest().url).toMatch(/\/mark-duplicate$/);
    expect(await lastRequest().json()).toEqual({ existingPatientId: match.id });
  });

  it('refreshes the pending queue and reports a patient already resolved elsewhere', async () => {
    ui.pages.set('search', [{ items: [patient], nextCursor: null } as Page]);
    ui.fetch.mockResolvedValueOnce(
      Response.json({ code: 'PATIENT_STATE_CHANGED' }, { status: 409 }),
    );
    const screen = <VerificationQueue />;
    render(screen);
    handler('button', 'onClick', 'Verify')();
    await expect(lastMutation()).rejects.toThrow('This record was already resolved');
    expect(ui.invalidateQueries).toHaveBeenCalledWith({
      queryKey: ['clinic', orgId, 'patients', 'search'],
    });
    expect(render(screen)).toContain('This record was already resolved');
  });

  it('blocks duplicate deactivation without an existing patient and excludes the target from search', async () => {
    ui.records.set('patients', { ...patient, cancellationVisits: [] });
    const screen = (
      <DeactivatePatientDialog
        orgId={orgId}
        clinic={clinic}
        patientId={patient.id}
        onClose={vi.fn()}
      />
    );
    render(screen);
    handler('select', 'onChange')({ target: { value: 'duplicate_of_existing' } });
    render(screen);
    handler('button', 'onClick', 'Deactivate')();
    expect(ui.mutations).toHaveLength(0);
    expect(ui.fetch).not.toHaveBeenCalled();

    const existing = { ...patient, id: match.id, mrn: match.mrn };
    ui.pages.set('search', [{ items: [patient, existing], nextCursor: null } as Page]);
    ui.fetch.mockResolvedValueOnce(Response.json({ ...patient, status: 'inactive' }));
    const markup = render(screen);
    expect(markup).not.toContain(`Select ${patient.mrn}`);
    handler('button', 'onClick', `Select ${match.mrn}`)();
    render(screen);
    handler('button', 'onClick', 'Deactivate')();
    await lastMutation();
    expect(await lastRequest().json()).toEqual({
      reasonCode: 'duplicate_of_existing',
      existingPatientId: match.id,
    });
  });

  it.each([
    { label: 'doctor only', assignments: roles('doctor'), allowed: false },
    { label: 'receptionist', assignments: roles('receptionist'), allowed: true },
    {
      label: 'doctor plus receptionist',
      assignments: roles('doctor', 'receptionist'),
      allowed: true,
    },
  ])(
    'shows Verify and queue navigation according to the $label grants',
    ({ assignments, allowed }) => {
      ui.roles = assignments;
      const profile = render(<PatientProfile patientId={patient.id} />);
      expect(profile.includes('>Verify</button>')).toBe(allowed);
      expect(
        clinicNavigation(assignments).some(({ path }) => path === '/patients/verification-queue'),
      ).toBe(allowed);
    },
  );

  it('keeps search criteria out of URLs and persists no data across search, registration and profile', async () => {
    const history = { pushState: vi.fn(), replaceState: vi.fn() };
    const localStorage = { setItem: vi.fn() };
    const sessionStorage = { setItem: vi.fn() };
    vi.stubGlobal('history', history);
    vi.stubGlobal('localStorage', localStorage);
    vi.stubGlobal('sessionStorage', sessionStorage);
    vi.stubGlobal('window', { history, localStorage, sessionStorage });
    vi.stubGlobal('document', { title: 'Clinik OS' });
    const screen = <PatientSearch orgId={orgId} clinic={clinic} />;
    render(screen);
    handler(
      'form',
      'onSubmit',
      'Patient search',
    )(
      form({
        q: 'Synthetic Orchid',
        dob: patient.dateOfBirth,
        status: 'active',
        verification: 'pending',
      }),
    );
    render(screen);
    const query = ui.queries[0];
    expect(query.enabled).toBe(true);
    expect(JSON.stringify(query.queryKey)).not.toMatch(/Orchid|1992-02-14/);
    ui.fetch.mockResolvedValueOnce(Response.json({ items: [patient], nextCursor: 'next' }));
    const page = await query.queryFn({ signal: new AbortController().signal });
    expect(query.getNextPageParam(page)).toBe('next');
    const search = lastRequest();
    expect(search.method).toBe('POST');
    expect(search.url).toBe('https://test.invalid/api/v1/orgs/test-org/patients/search');
    expect(await search.json()).toMatchObject({
      q: 'Synthetic Orchid',
      dob: patient.dateOfBirth,
      status: 'active',
      verification: 'pending',
    });
    expect(ui.push).not.toHaveBeenCalled();
    expect(ui.replace).not.toHaveBeenCalled();

    ui.states.length = 0;
    ui.fetch.mockResolvedValueOnce(Response.json(patient, { status: 201 }));
    render(<RegistrationForm orgId={orgId} clinic={clinic} />);
    handler(
      'form',
      'onSubmit',
      'Register patient',
    )(
      form({
        firstName: patient.firstName,
        lastName: patient.lastName,
        dateOfBirth: patient.dateOfBirth,
        email: patient.email!,
        dialCode: '+1',
        phone: '2025550101',
      }),
    );
    await lastMutation();
    expect(ui.push).toHaveBeenCalledExactlyOnceWith(`${clinic}/patients/${patient.id}`);

    ui.states.length = 0;
    render(<PatientProfile patientId={patient.id} />);
    for (const effect of ui.effects) effect();
    expect(history.pushState).not.toHaveBeenCalled();
    expect(history.replaceState).not.toHaveBeenCalled();
    expect(localStorage.setItem).not.toHaveBeenCalled();
    expect(sessionStorage.setItem).not.toHaveBeenCalled();
  });

  it('keeps patient identifiers out of the profile document title', () => {
    vi.stubGlobal('document', { title: 'Clinik OS' });
    render(<PatientProfile patientId={patient.id} />);
    const cleanup = ui.effects.map((effect) => effect());
    expect(document.title).toBe('Clinik OS');
    expect(document.title).not.toContain(patient.mrn);
    expect(document.title).not.toMatch(/Synthetic|Orchid/);
    for (const dispose of cleanup) dispose?.();
    expect(document.title).toBe('Clinik OS');
  });
});

describe('M2a doctor editor', () => {
  beforeEach(() => {
    ui.records.set('doctors', {
      id: doctorId,
      userId: doctorUser,
      displayName: 'Dr. Synthetic',
      isActive: true,
      registrationNumber: 'REG-01',
      defaultSlotMinutes: 15,
    });
  });

  it('shows the registration number as text and excludes it from a doctor self-edit', async () => {
    ui.roles = roles('doctor');
    ui.userId = doctorUser;
    const markup = render(<DoctorProfile doctorId={doctorId} />);
    expect(markup).toContain('<dd>REG-01</dd>');
    expect(markup).not.toContain('name="registrationNumber"');
    ui.fetch.mockResolvedValueOnce(Response.json({ id: doctorId }));
    handler(
      'form',
      'onSubmit',
      'Edit doctor profile',
    )(
      form({
        specialty: 'Family medicine',
        bio: 'Synthetic bio',
        defaultSlotMinutes: '20',
        registrationNumber: 'REG-02',
      }),
    );
    await lastMutation();
    expect(await lastRequest().json()).toEqual({
      specialty: 'Family medicine',
      bio: 'Synthetic bio',
      defaultSlotMinutes: 20,
    });
  });

  it('shows the profile as read-only to a manager in the same branch', () => {
    ui.roles = roles('branch_manager');
    ui.userId = 'manager-user';
    const markup = render(<DoctorProfile doctorId={doctorId} />);
    expect(markup).toContain('<dd>REG-01</dd>');
    expect(markup).not.toContain('name="registrationNumber"');
    expect(markup).not.toContain('Save profile');
  });

  it('hides the editor from a branch manager outside the doctor assignments', () => {
    ui.roles = [{ role: 'branch_manager', branchId: 'different-branch' }];
    expect(render(<DoctorProfile doctorId={doctorId} />)).not.toContain('Save profile');
  });
});
