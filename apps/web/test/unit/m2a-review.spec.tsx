import type { RoleScope } from '@clinik/shared';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DoctorProfile } from '@/features/doctors/profile';
import { Doctors } from '@/features/doctors/list';
import {
  clinicNavigation,
  doctorProfileAccess,
  organizationNavigation,
} from '@/features/m1/permissions';
import { useLogout } from '@/features/m1/session';
import { FormDialog } from '@/features/m1/ui';
import { DeactivatePatientDialog } from '@/features/patients/disposition';
import { clinicToday, readDemographics } from '@/features/patients/demographics';
import type { DuplicateMatch, Patient } from '@/features/patients/patient-data';
import { PatientProfile } from '@/features/patients/profile';
import { RegistrationForm } from '@/features/patients/registration';
import { PatientSearch } from '@/features/patients/search';
import { VerificationQueue } from '@/features/patients/verification-queue';
import { displayError, problemMessage, resourceData } from '@/lib/api-client/problems';
import type { components } from '@/lib/api-client/schema';

type Policy = components['schemas']['PolicyDto'];

type HostProps = {
  children?: unknown;
  'aria-label'?: string;
  readOnly?: boolean;
  onClick?: () => void;
  onChange?: (event: { target: { value: string } }) => void;
  onSubmit?: (event: { preventDefault: () => void; currentTarget: FormData }) => void;
};
type Page = { nextCursor: string | null };
type InfiniteOptions = {
  queryKey: readonly unknown[];
  enabled?: boolean;
  gcTime?: number;
  queryFn: (context: { pageParam?: string; signal: AbortSignal }) => Promise<unknown>;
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
  cancelQueries: vi.fn(),
  clear: vi.fn(),
  mutations: [] as Promise<unknown>[],
}));

// The unit runner has no DOM. Capture handlers and replay render state while sending
// requests through the real openapi-fetch client.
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
    cancelQueries: ui.cancelQueries,
    clear: ui.clear,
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
const policy: Policy = {
  id: '00000000-0000-4000-8000-000000000010',
  organizationId: orgId,
  patientId: patient.id,
  payerName: 'Synthetic Payer',
  memberId: 'MEM-1',
  planName: null,
  groupNumber: null,
  validFrom: '2026-01-01',
  validTo: '2026-06-01',
  isPrimary: false,
  status: 'active',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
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

function selectHandlers() {
  return ui.hosts
    .filter(({ tag, props }) => tag === 'select' && props.onChange)
    .map(({ props }) => props.onChange!);
}

function demographicsValues(overrides: Record<string, string> = {}) {
  return {
    firstName: patient.firstName,
    lastName: patient.lastName,
    dateOfBirth: patient.dateOfBirth,
    sexAtBirth: '',
    gender: '',
    email: patient.email!,
    dialCode: '+1',
    phone: '2025550101',
    addressLine1: '',
    addressLine2: '',
    city: '',
    region: '',
    postalCode: '',
    country: '',
    preferredBranchId: '',
    ...overrides,
  };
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

function settleLastMutation() {
  void ui.mutations.at(-1)?.catch(() => undefined);
}

beforeEach(() => {
  ui.roles = roles('org_owner');
  ui.userId = 'other-user';
  ui.states.length = 0;
  ui.mutations.length = 0;
  ui.pages.clear();
  ui.records.clear();
  ui.records.set('settings', { defaultTimezone: 'Asia/Kolkata' });
  ui.records.set('branches', [{ id: branchId, name: 'Synthetic branch', status: 'active' }]);
  ui.records.set('patients', patient);
  ui.fetch.mockReset();
  ui.push.mockReset();
  ui.replace.mockReset();
  ui.invalidateQueries.mockReset();
  ui.cancelQueries.mockReset();
  ui.clear.mockReset();

  const NativeFormData = FormData;
  class UnitFormData extends NativeFormData {
    constructor(source?: FormData) {
      super();
      source?.forEach((value, name) => this.append(name, value));
    }
  }
  vi.stubGlobal('FormData', UnitFormData);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('M1 navigation regression', () => {
  it.each([
    {
      label: 'platform admin',
      assignments: [] as RoleScope[],
      platform: true,
      menu: ['Dashboard'],
    },
    {
      label: 'org owner',
      assignments: roles('org_owner'),
      platform: false,
      menu: [
        'Dashboard',
        'Calendar',
        'Patients',
        'Verification queue',
        'Doctors',
        'Invoices',
        'Claims',
        'Services',
        'Branches',
        'Members',
        'Audit log',
        'Settings',
      ],
    },
    {
      label: 'org admin',
      assignments: roles('org_admin'),
      platform: false,
      menu: [
        'Dashboard',
        'Calendar',
        'Patients',
        'Verification queue',
        'Doctors',
        'Invoices',
        'Claims',
        'Services',
        'Branches',
        'Members',
        'Audit log',
        'Settings',
      ],
    },
    {
      label: 'branch manager',
      assignments: roles('branch_manager'),
      platform: false,
      menu: [
        'Dashboard',
        'Calendar',
        'Patients',
        'Verification queue',
        'Doctors',
        'Invoices',
        'Claims',
        'Services',
        'Branches',
        'Members',
      ],
    },
    {
      label: 'doctor',
      assignments: roles('doctor'),
      platform: false,
      menu: ['Dashboard', 'Today', 'Calendar', 'Patients', 'Doctors', 'Services'],
    },
    {
      label: 'receptionist',
      assignments: roles('receptionist'),
      platform: false,
      menu: [
        'Dashboard',
        'Today',
        'Calendar',
        'Patients',
        'Verification queue',
        'Doctors',
        'Invoices',
        'Claims',
        'Services',
      ],
    },
  ])(
    'keeps the $label menu scoped to their available routes',
    ({ assignments, platform, menu }) => {
      expect(clinicNavigation(assignments, platform).map(({ label }) => label)).toEqual(menu);
      expect(clinicNavigation(assignments, true)).toEqual(organizationNavigation(assignments));
    },
  );
});

describe('patient birth date validation', () => {
  it('accepts the organization calendar date even when the browser date is still the day before', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-29T19:30:00Z'));
    const today = clinicToday('Asia/Kolkata');
    expect(today).toBe('2026-11-30');
    const result = readDemographics(
      form(demographicsValues({ dateOfBirth: '2026-11-30' })).currentTarget,
      today,
    );
    expect(result).not.toHaveProperty('errors');
    expect('dateOfBirth' in result && result.dateOfBirth).toBe('2026-11-30');
    const invalid = readDemographics(
      form(demographicsValues({ dateOfBirth: '2026-12-01' })).currentTarget,
      today,
    );
    expect('errors' in invalid && invalid.errors).toStrictEqual({
      dateOfBirth: 'Enter a valid date of birth between 1900 and today.',
    });
  });
});

describe('browser data hygiene', () => {
  it('escapes patient-authored text in search, registration dialog, profile and queue', async () => {
    const malicious: Patient = { ...patient, firstName: '<img src=x onerror=alert(1)>' };
    const maliciousMatch: DuplicateMatch = { ...match, firstName: malicious.firstName };

    ui.pages.set('search', [{ items: [malicious], nextCursor: null } as Page]);
    let screen = <PatientSearch orgId={orgId} clinic={clinic} />;
    let markup = render(screen);
    expect(markup).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(markup).not.toContain('<img src=x');

    ui.records.set('patients', malicious);
    markup = render(<PatientProfile patientId={patient.id} />);
    expect(markup).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(markup).not.toContain('<img src=x');

    ui.pages.set('search', [{ items: [malicious], nextCursor: null } as Page]);
    markup = render(<VerificationQueue />);
    expect(markup).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(markup).not.toContain('<img src=x');

    ui.states.length = 0;
    ui.fetch.mockResolvedValueOnce(
      Response.json(
        { code: 'POSSIBLE_DUPLICATE', matches: [maliciousMatch], truncated: false },
        { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
      ),
    );
    screen = <RegistrationForm orgId={orgId} clinic={clinic} />;
    render(screen);
    handler(
      'form',
      'onSubmit',
      'Register patient',
    )(
      form({
        firstName: malicious.firstName,
        lastName: malicious.lastName,
        dateOfBirth: malicious.dateOfBirth,
        email: malicious.email!,
        dialCode: '+1',
        phone: '2025550101',
      }),
    );
    await lastMutation();
    markup = render(screen);
    expect(markup).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(markup).not.toContain('<img src=x');
  });

  it('writes nothing to URLs or storage while running the registry screens', async () => {
    const setItem = vi.fn();
    const removeItem = vi.fn();
    const open = vi.fn();
    vi.stubGlobal('localStorage', { setItem, removeItem });
    vi.stubGlobal('sessionStorage', { setItem, removeItem });
    vi.stubGlobal('indexedDB', { open });
    vi.stubGlobal('history', { pushState: vi.fn(), replaceState: vi.fn() });

    ui.pages.set('search', [{ items: [patient], nextCursor: null } as Page]);
    ui.pages.set('duplicates', [{ items: [match], nextCursor: null } as Page]);
    render(<PatientSearch orgId={orgId} clinic={clinic} />);
    render(<VerificationQueue />);
    render(<PatientProfile patientId={patient.id} />);
    render(
      <DeactivatePatientDialog
        orgId={orgId}
        clinic={clinic}
        patientId={patient.id}
        onClose={vi.fn()}
      />,
    );

    expect(setItem).not.toHaveBeenCalled();
    expect(removeItem).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    expect(ui.push).not.toHaveBeenCalled();
    expect(ui.replace).not.toHaveBeenCalled();
  });

  it('clears the query cache on logout', async () => {
    ui.fetch.mockResolvedValueOnce(new Response(null, { status: 204 }));
    let logout: ReturnType<typeof useLogout> | undefined;
    function Probe() {
      logout = useLogout();
      return null;
    }
    render(<Probe />);
    if (!logout) throw new Error('useLogout was not captured');
    await logout.mutateAsync();
    expect(ui.cancelQueries).toHaveBeenCalled();
    expect(ui.clear).toHaveBeenCalled();
    expect(ui.replace).toHaveBeenCalledWith('/login');
  });
});

describe('patient query paging', () => {
  it('passes the next cursor and stops when the server returns null', async () => {
    render(<PatientSearch orgId={orgId} clinic={clinic} />);
    handler('form', 'onSubmit', 'Patient search')(form({ q: 'Orchid' }));
    render(<PatientSearch orgId={orgId} clinic={clinic} />);
    const query = ui.queries.at(-1)!;
    expect(query.gcTime).toBe(0);

    ui.fetch.mockResolvedValueOnce(Response.json({ items: [patient], nextCursor: 'cursor-2' }));
    const first = (await query.queryFn({
      pageParam: undefined,
      signal: new AbortController().signal,
    })) as Page & { items: Patient[] };
    expect(await lastRequest().json()).toEqual({ q: 'Orchid', limit: 50 });
    expect(query.getNextPageParam(first)).toBe('cursor-2');

    ui.fetch.mockResolvedValueOnce(Response.json({ items: [patient], nextCursor: null }));
    const second = (await query.queryFn({
      pageParam: 'cursor-2',
      signal: new AbortController().signal,
    })) as Page;
    expect(await lastRequest().json()).toEqual({ q: 'Orchid', cursor: 'cursor-2', limit: 50 });
    expect(query.getNextPageParam(second)).toBeUndefined();
  });
});

describe('demographics editing', () => {
  it('patches only the changed field and sends one request for a double submit', async () => {
    ui.roles = roles('org_owner');
    ui.records.set('patients', patient);
    ui.fetch.mockResolvedValueOnce(Response.json({ ...patient, city: 'Pune' }));
    const screen = <PatientProfile patientId={patient.id} />;
    render(screen);
    handler('button', 'onClick', 'Edit demographics')();
    render(screen);
    const submit = handler('form', 'onSubmit', 'Edit demographics');
    const values = form(demographicsValues({ city: 'Pune' }));
    submit(values);
    submit(values);
    await lastMutation();
    expect(ui.fetch).toHaveBeenCalledTimes(1);
    expect(lastRequest().method).toBe('PATCH');
    expect(await lastRequest().json()).toEqual({ city: 'Pune' });
  });

  it('reports a validation error against the field that failed', () => {
    ui.roles = roles('org_owner');
    const screen = <PatientProfile patientId={patient.id} />;
    render(screen);
    handler('button', 'onClick', 'Edit demographics')();
    render(screen);
    handler(
      'form',
      'onSubmit',
      'Edit demographics',
    )(form(demographicsValues({ email: 'not-an-email' })));
    const markup = render(screen);
    expect(ui.fetch).not.toHaveBeenCalled();
    const email = markup.match(/<input[^>]*name="email"[^>]*>/)?.[0] ?? '';
    expect(markup).toContain('Enter a valid email address.');
    expect(email).toContain('aria-invalid="true"');
  });
});

describe('insurance', () => {
  it('adds a policy once for a double submit', async () => {
    ui.records.set('patients', patient);
    ui.pages.set('policies', [{ items: [], nextCursor: null } as Page]);
    ui.fetch.mockResolvedValueOnce(Response.json({ ...policy, id: 'new-policy' }, { status: 201 }));
    const screen = <PatientProfile patientId={patient.id} />;
    render(screen);
    handler('button', 'onClick', 'Add policy')();
    render(screen);
    const submit = handler('form', 'onSubmit', 'Add insurance policy');
    const values = form({ payerName: 'Synthetic Payer', memberId: 'MEM-1' });
    submit(values);
    submit(values);
    await lastMutation();
    expect(ui.fetch).toHaveBeenCalledTimes(1);
    expect(lastRequest().method).toBe('POST');
    expect(await lastRequest().json()).toEqual({
      payerName: 'Synthetic Payer',
      memberId: 'MEM-1',
      planName: null,
      groupNumber: null,
      validFrom: null,
      validTo: null,
      isPrimary: false,
      status: 'active',
    });
  });

  it('edits a policy once for a double submit', async () => {
    ui.records.set('patients', patient);
    ui.pages.set('policies', [{ items: [policy], nextCursor: null } as Page]);
    ui.fetch.mockResolvedValueOnce(Response.json(policy));
    const screen = <PatientProfile patientId={patient.id} />;
    render(screen);
    handler('button', 'onClick', `Edit policy for ${policy.payerName}`)();
    render(screen);
    const submit = handler('form', 'onSubmit', 'Edit insurance policy');
    const values = form({
      payerName: policy.payerName,
      memberId: policy.memberId,
      planName: '',
      groupNumber: '',
      validFrom: policy.validFrom!,
      validTo: policy.validTo!,
    });
    submit(values);
    submit(values);
    await lastMutation();
    expect(ui.fetch).toHaveBeenCalledTimes(1);
    expect(lastRequest().method).toBe('PATCH');
    expect(lastRequest().url).toContain(`/insurance-policies/${policy.id}`);
  });

  it('shows the primary-policy conflict inline', async () => {
    ui.records.set('patients', patient);
    ui.pages.set('policies', [{ items: [], nextCursor: null } as Page]);
    ui.fetch.mockResolvedValueOnce(
      Response.json({ code: 'PRIMARY_POLICY_EXISTS' }, { status: 409 }),
    );
    const screen = <PatientProfile patientId={patient.id} />;
    render(screen);
    handler('button', 'onClick', 'Add policy')();
    render(screen);
    handler(
      'form',
      'onSubmit',
      'Add insurance policy',
    )(form({ payerName: 'Synthetic Payer', memberId: 'MEM-1' }));
    await expect(lastMutation()).rejects.toThrow(
      'This patient already has an active primary policy.',
    );
  });

  // D14 expects the browser to block valid_to < valid_from. The current form submits it.
  it('blocks an end date that precedes the start date before sending', () => {
    ui.records.set('patients', patient);
    ui.pages.set('policies', [{ items: [policy], nextCursor: null } as Page]);
    const screen = <PatientProfile patientId={patient.id} />;
    render(screen);
    handler('button', 'onClick', `Edit policy for ${policy.payerName}`)();
    render(screen);
    handler(
      'form',
      'onSubmit',
      'Edit insurance policy',
    )(
      form({
        payerName: policy.payerName,
        memberId: policy.memberId,
        planName: '',
        groupNumber: '',
        validFrom: '2026-01-01',
        validTo: '2025-12-31',
      }),
    );
    settleLastMutation();
    expect(ui.fetch).not.toHaveBeenCalled();
  });
});

describe('mutation guards and error messages', () => {
  it('runs a FormDialog action once for two submits before the request settles', async () => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const action = vi.fn(() => pending);
    render(<FormDialog title="Edit branch" submit="Save" onClose={vi.fn()} action={action} />);
    const submit = handler('form', 'onSubmit', 'Edit branch');
    try {
      submit(form({ name: 'Synthetic branch' }));
      submit(form({ name: 'Synthetic branch' }));
      expect(action).toHaveBeenCalledTimes(1);
    } finally {
      release();
    }
    await lastMutation();
  });

  it('creates a patient once for a double submit', async () => {
    ui.fetch.mockResolvedValueOnce(Response.json(patient, { status: 201 }));
    render(<RegistrationForm orgId={orgId} clinic={clinic} />);
    const submit = handler('form', 'onSubmit', 'Register patient');
    const values = form(demographicsValues());
    submit(values);
    submit(values);
    await lastMutation();
    expect(ui.fetch).toHaveBeenCalledTimes(1);
    expect(lastRequest().method).toBe('POST');
    expect(ui.push).toHaveBeenCalledWith(`${clinic}/patients/${patient.id}`);
  });

  it('marks a duplicate once for a double submit', async () => {
    ui.records.set('patients', { ...patient, cancellationVisits: [] });
    ui.pages.set('search', [{ items: [patient], nextCursor: null } as Page]);
    ui.pages.set('duplicates', [{ items: [match], nextCursor: null } as Page]);
    ui.fetch.mockResolvedValueOnce(Response.json({ ...patient, status: 'inactive' }));
    const screen = <VerificationQueue />;
    render(screen);
    handler('select', 'onChange')({ target: { value: match.id } });
    render(screen);
    const submit = handler('form', 'onSubmit');
    submit(form({}));
    submit(form({}));
    await lastMutation();
    expect(ui.fetch).toHaveBeenCalledTimes(1);
    expect(lastRequest().url).toMatch(/\/mark-duplicate$/);
    expect(await lastRequest().json()).toEqual({ existingPatientId: match.id });
  });

  it('verifies a patient once for a double click', async () => {
    ui.records.set('patients', patient);
    ui.pages.set('duplicates', [{ items: [], nextCursor: null } as Page]);
    ui.pages.set('policies', [{ items: [], nextCursor: null } as Page]);
    ui.fetch.mockResolvedValueOnce(Response.json({ ...patient, verificationStatus: 'verified' }));
    const screen = <PatientProfile patientId={patient.id} />;
    render(screen);
    const verify = handler('button', 'onClick', 'Verify');
    verify();
    verify();
    await lastMutation();
    expect(ui.fetch).toHaveBeenCalledTimes(1);
    expect(lastRequest().url).toMatch(/\/verify$/);
  });

  it('deactivates a patient once for a double click with only the reason code', async () => {
    ui.records.set('patients', { ...patient, cancellationVisits: [] });
    ui.fetch.mockResolvedValueOnce(Response.json({ ...patient, status: 'inactive' }));
    const screen = (
      <DeactivatePatientDialog
        orgId={orgId}
        clinic={clinic}
        patientId={patient.id}
        onClose={vi.fn()}
      />
    );
    render(screen);
    handler('select', 'onChange')({ target: { value: 'patient_request' } });
    render(screen);
    const deactivate = handler('button', 'onClick', 'Deactivate');
    deactivate();
    deactivate();
    await lastMutation();
    expect(ui.fetch).toHaveBeenCalledTimes(1);
    expect(await lastRequest().json()).toEqual({ reasonCode: 'patient_request' });
  });

  it('saves the registration number once for an owner double submit', async () => {
    ui.roles = roles('org_owner');
    ui.records.set('doctors', {
      id: doctorId,
      userId: doctorUser,
      displayName: 'Dr. Synthetic',
      isActive: true,
      specialty: null,
      bio: null,
      registrationNumber: 'REG-01',
      defaultSlotMinutes: 15,
    });
    ui.fetch.mockResolvedValueOnce(Response.json({ id: doctorId }));
    const screen = <DoctorProfile doctorId={doctorId} />;
    render(screen);
    const submit = handler('form', 'onSubmit', 'Edit doctor profile');
    const values = form({
      specialty: 'Family medicine',
      bio: 'Synthetic bio',
      defaultSlotMinutes: '20',
      registrationNumber: 'REG-02',
    });
    submit(values);
    submit(values);
    await lastMutation();
    expect(ui.fetch).toHaveBeenCalledTimes(1);
    expect(lastRequest().method).toBe('PATCH');
    expect(await lastRequest().json()).toEqual({ registrationNumber: 'REG-02' });
  });

  it('shows the branch-inactive message on a patient edit', async () => {
    ui.roles = roles('org_owner');
    ui.fetch.mockResolvedValueOnce(Response.json({ code: 'BRANCH_INACTIVE' }, { status: 422 }));
    const screen = <RegistrationForm orgId={orgId} clinic={clinic} />;
    render(screen);
    handler(
      'form',
      'onSubmit',
      'Register patient',
    )(form(demographicsValues({ preferredBranchId: branchId })));
    await expect(lastMutation()).rejects.toThrow(
      'This branch is inactive. Choose an active branch.',
    );
  });

  it('maps a 403 and a 404 to the messages in problems.ts', () => {
    const denied = ((): Error | void => {
      try {
        resourceData({ response: new Response(null, { status: 403 }) });
      } catch (error) {
        return error as Error;
      }
    })();
    const missing = ((): Error | void => {
      try {
        resourceData({ response: new Response(null, { status: 404 }) });
      } catch (error) {
        return error as Error;
      }
    })();
    expect(displayError(denied)).toBe(problemMessage({ code: 'FORBIDDEN' }));
    expect(displayError(missing)).toBe('Record not found.');
  });
});

describe('dialog accessibility', () => {
  it('labels every control in the insurance editor', () => {
    ui.records.set('patients', patient);
    ui.pages.set('policies', [{ items: [], nextCursor: null } as Page]);
    render(<PatientProfile patientId={patient.id} />);
    handler('button', 'onClick', 'Add policy')();
    const editor = render(<PatientProfile patientId={patient.id} />);
    const labels = (editor.match(/<label/g) ?? []).length;
    const controls = (editor.match(/<(input|select|textarea)/g) ?? []).length;
    expect(editor).toContain('Add insurance policy');
    expect(controls).toBeGreaterThan(0);
    expect(labels).toBeGreaterThanOrEqual(controls);
  });
});

describe('doctor editing scope', () => {
  it('changes the doctor request params with the branch and active filters', async () => {
    ui.records.set('branches', [{ id: branchId, name: 'Synthetic branch', status: 'active' }]);
    render(<Doctors />);
    selectHandlers()[0]({ target: { value: branchId } });
    render(<Doctors />);
    selectHandlers()[1]({ target: { value: 'true' } });
    render(<Doctors />);
    const query = ui.queries.at(-1)!;
    ui.fetch.mockResolvedValueOnce(Response.json({ items: [], nextCursor: null }));
    await query.queryFn({ pageParam: undefined, signal: new AbortController().signal });
    const url = new URL(lastRequest().url);
    expect(url.searchParams.get('branchId')).toBe(branchId);
    expect(url.searchParams.get('active')).toBe('true');
    expect(url.searchParams.get('cursor')).toBeNull();
  });

  it('treats a branch manager in or out of scope as read-only', () => {
    const access = doctorProfileAccess(
      [{ role: 'branch_manager', branchId: 'other-branch' }],
      'manager-user',
      { userId: doctorUser, isActive: true },
    );
    expect(access).toEqual({ canEditProfile: false, canEditRegistration: false });
    expect(
      doctorProfileAccess(roles('branch_manager'), 'manager-user', {
        userId: doctorUser,
        isActive: true,
      }),
    ).toEqual(access);
  });

  it('lets a doctor edit their own profile but not the registration number', () => {
    const access = doctorProfileAccess(roles('doctor'), doctorUser, {
      userId: doctorUser,
      isActive: true,
    });
    expect(access).toEqual({ canEditProfile: true, canEditRegistration: false });
  });
});
