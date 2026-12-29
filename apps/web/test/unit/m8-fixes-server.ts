// A mock API for the slice 3 browser tests. Every row names its clinic, patient or branch and the
// filter it was read with, so a row on the wrong page shows. Synthetic data only.
import type { Browser, Page } from '@playwright/test';

export const origin = 'http://clinik.test';
export const now = '2026-12-24T04:45:00.000Z';
const minutes = (iso: string, count: number) =>
  new Date(Date.parse(iso) + count * 60_000).toISOString();

export type Reply = { status?: number; json?: unknown };
export type Call = { method: string; path: string; query: URLSearchParams; body: unknown };
export type Answer = (call: Call) => Reply | undefined;

export const invoice = (values: object = {}) => ({
  id: 'invoice',
  organizationId: 'a',
  clinic: 'Lotus Clinic',
  timezone: 'Asia/Kolkata',
  invoiceNumber: 'INV-000038',
  status: 'issued',
  issuedAt: now,
  dueDate: null,
  subtotalMinor: 80_000,
  discountMinor: 0,
  totalMinor: 80_000,
  amountPaidMinor: 30_000,
  balanceMinor: 50_000,
  payable: true,
  items: [],
  claims: [],
  payments: [],
  ...values,
});
export const lab = (values: object = {}) => ({
  display: 'Synthetic test',
  effectiveAt: now,
  valueNumeric: '13.4',
  valueText: null,
  unit: 'g/dL',
  interpretation: 'high',
  referenceLow: '12',
  referenceHigh: '13',
  reportId: null,
  ...values,
});
export const patient = (id: string, values: object = {}) => ({
  id,
  organizationId: 'a',
  mrn: `MRN-${id}`,
  firstName: 'Synthetic',
  lastName: id,
  dateOfBirth: '1990-01-01',
  status: 'active',
  verificationStatus: 'verified',
  verifiedAt: now,
  verifiedBy: null,
  sourceSystem: 'manual',
  deceasedAt: null,
  createdAt: now,
  updatedAt: now,
  ...values,
});
export const read = (id: string, values: object = {}) => ({
  id,
  occurredAt: now,
  actorUserId: 'reader',
  actorType: 'user',
  actorLabel: 'member',
  actorName: 'Synthetic Reader',
  action: 'clinical.read',
  resourceType: 'chart',
  resourceId: null,
  outcome: 'success',
  changedFields: null,
  branchId: null,
  ...values,
});
const page = (items: unknown[]) => ({ json: { items, nextCursor: null } });

function portalAnswer({ path, query, method }: Call): Reply | undefined {
  if (path === '/portal/profiles')
    return {
      json: [
        ['p1', 'Lotus Clinic', 'lotus', 'Asha Synthetic'],
        ['p2', 'Fern Clinic', 'fern', 'Ravi Synthetic'],
      ].map(([patientId, clinic, slug, patientName]) => ({
        patientId,
        patientName,
        clinic,
        slug,
        timezone: 'Asia/Kolkata',
        verified: true,
      })),
    };
  const [, id, list] = /^\/portal\/profiles\/(\w+)\/([\w-]+)$/.exec(path) ?? [];
  if (list === 'appointments' && method === 'GET')
    return {
      json: [
        {
          id: `${id}-visit`,
          branch: 'Main',
          doctor: `Visit ${id} ${query.get('upcoming') === 'true' ? 'upcoming' : 'any'}`,
          timezone: 'Asia/Kolkata',
          visitMode: 'in_person',
          status: 'scheduled',
          canCancel: true,
          startsAt: '2026-12-29T09:30:00.000Z',
          endsAt: '2026-12-29T09:45:00.000Z',
          sessionId: null,
          clinicId: 'a',
        },
      ],
    };
  if (list === 'appointments') return { status: 201, json: {} };
  if (list === 'invoices') return { json: [invoice({ invoiceNumber: `Bill ${id}` })] };
  if (list === 'lab-results') return { json: [lab({ display: `Lab ${id}` })] };
  if (list === 'visits')
    return { json: [{ startedAt: now, diagnoses: [], facility: `Facility ${id}` }] };
  if (list === 'diagnoses' || list === 'prescriptions') return { json: [] };
  if (path.startsWith('/portal/') && path.endsWith('/slots')) {
    const startsAt = minutes(query.get('from')!, 24 * 60);
    return page([{ startsAt, endsAt: minutes(startsAt, 15), visitModes: ['in_person'] }]);
  }
  if (/^\/portal\/orgs\/\w+$/.test(path))
    return {
      json: {
        branches: [
          {
            id: 'main',
            name: 'Main',
            timezone: 'Asia/Kolkata',
            doctors: [{ id: 'd1', name: 'Dr Synthetic Rao', specialty: null }],
          },
        ],
      },
    };
  if (path === '/portal/invoices') return { json: [invoice()] };
  if (path === '/portal/video-visits') return { json: [] };
  return undefined;
}

function staffAnswer({ path, query, method, body }: Call): Reply | undefined {
  const [, org, rest = ''] = /^\/orgs\/(\w+)(.*)$/.exec(path) ?? [];
  if (!org) return undefined;
  const at = (kind: string, filter: string | null) => `${kind} ${org} ${filter ?? 'all'}`;
  const branches = [`${org}-main`, `${org}-west`];
  if (rest === '')
    return {
      json: { id: org, name: org, slug: org, defaultTimezone: 'Asia/Kolkata', updatedAt: now },
    };
  if (rest === '/branches')
    return {
      json: branches.map((id) => ({
        id,
        name: id.endsWith('main') ? 'Main' : 'West',
        code: id.toUpperCase(),
        status: 'active',
        timezone: 'Asia/Kolkata',
      })),
    };
  if (rest === '/invoices')
    return page([
      {
        id: 'invoice',
        invoiceNumber: 'INV-000041',
        patientName: at('Invoice', query.get('status')),
        mrn: 'MRN-1',
        branch: 'Main',
        status: 'issued',
        totalMinor: 40_000,
        balanceMinor: 40_000,
      },
    ]);
  if (rest === '/insurance-claims')
    return {
      json: [
        {
          id: 'claim',
          claimNumber: 'CLM-1',
          invoiceNumber: 'INV-1',
          patientName: at('Claim', query.get('status')),
          payerName: 'Synthetic Payer',
          status: 'submitted',
          amountClaimedMinor: 1,
          amountApprovedMinor: null,
        },
      ],
    };
  if (rest === '/service-codes')
    return {
      json: [
        {
          id: 'service',
          code: 'SYN-1',
          name: at('Service', query.get('includeInactive')),
          category: null,
          unitPriceMinor: 100,
          isActive: true,
        },
      ],
    };
  if (rest.startsWith('/service-codes/')) return { json: {} };
  const doctor = (id: string, displayName: string) => ({
    id,
    organizationId: org,
    userId: `${id}-user`,
    displayName,
    specialty: null,
    registrationNumber: null,
    bio: null,
    defaultSlotMinutes: 15,
    isActive: true,
    createdAt: now,
    updatedAt: now,
    branchIds: branches,
  });
  if (rest === '/doctors') return page([doctor('d1', at('Doctor', query.get('active')))]);
  const [, doctorId, schedule] = /^\/doctors\/(\w+)(\/[\w-]+)?$/.exec(rest) ?? [];
  if (doctorId && !schedule) return { json: doctor(doctorId, `Doctor ${doctorId}`) };
  if (schedule === '/availability-rules')
    return {
      json: [
        {
          id: 'rule',
          isoWeekday: 1,
          startMinute: 540,
          endMinute: 720,
          // Names the doctor, the branch and the date it was read with.
          slotMinutes:
            Number(query.get('on')!.slice(8)) +
            (query.get('branchId')!.endsWith('west') ? 100 : 0) +
            (doctorId === 'd2' ? 1_000 : 0),
          visitMode: 'both',
          effectiveFrom: '2026-01-01',
          effectiveTo: null,
        },
      ],
    };
  if (schedule === '/availability-exceptions') return { json: [] };
  const [, slotBranch] = /^\/branches\/([\w-]+)\/slots$/.exec(rest) ?? [];
  if (slotBranch) {
    const startsAt = minutes(query.get('from')!, slotBranch.endsWith('west') ? 780 : 720);
    return page([{ startsAt, endsAt: minutes(startsAt, 15), visitModes: ['in_person', 'video'] }]);
  }
  if (rest === '/invitations')
    return page([
      {
        id: 'invitation',
        email: `${query.get('status')}-${org}@example.test`,
        role: 'doctor',
        branchId: null,
        expiresAt: now,
        createdAt: now,
        status: 'pending',
      },
    ]);
  if (rest === '/members')
    return {
      json: [
        {
          userId: 'member',
          email: `member-${org}@example.test`,
          fullName: `Member ${org}`,
          joinedAt: now,
          roles: [],
          canEditRoles: false,
          canRemove: true,
        },
      ],
    };
  if (rest === '/audit-logs') {
    const who = query.get('patientId');
    return page([
      read('event', {
        actorName: who && `Reader ${org} ${who} ${query.get('action') ?? 'all'}`,
        action: who ? 'clinical.read' : at('event', query.get('action')),
      }),
    ]);
  }
  if (rest === '/patients/search') {
    const { q } = body as { q?: string };
    return page([patient('p1', { firstName: 'Found', lastName: `${org} ${q ?? 'all'}` })]);
  }
  const [, patientId, part] = /^\/patients\/(\w+)(\/[\w-]+)?$/.exec(rest) ?? [];
  if (patientId && !part && method === 'GET') return { json: patient(patientId) };
  if (part === '/possible-duplicates') return page([]);
  if (part === '/insurance-policies') return page([]);
  if (rest === '/appointments') {
    const startsAt = minutes(query.get('from')!, 600);
    const branch = query.get('branchId') ?? 'none';
    return {
      json: [
        {
          id: `${branch}-visit`,
          doctorId: 'd1',
          branchId: branch,
          patientId: 'p1',
          seriesId: null,
          patientName: `Visit ${branch} ${query.get('from')!.slice(0, 10)}`,
          doctorName: 'Dr Synthetic Rao',
          branchName: branch,
          timezone: 'Asia/Kolkata',
          visitMode: 'in_person',
          status: 'scheduled',
          startsAt,
          endsAt: minutes(startsAt, 15),
          reason: null,
          version: 1,
        },
      ],
    };
  }
  if (rest === '/my-open-visits') return { json: [] };
  return undefined;
}

export type Fixture = Awaited<ReturnType<typeof openFixture>>;

export async function openFixture(
  browser: Browser,
  files: { bundle: string; css: string },
  path: string,
  {
    answer = () => undefined,
    width = 1440,
    height = 900,
    role = 'org_owner',
    clinics = 2,
  }: { answer?: Answer; width?: number; height?: number; role?: string; clinics?: number } = {},
) {
  const calls: Call[] = [];
  const holds = new Set<{ match: (call: Call) => boolean; open: Promise<void> }>();
  const state = { userId: 'staff', answer, signedOut: false };
  const page: Page = await browser.newPage({
    viewport: { width, height },
    reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(5_000);
  await page.clock.setFixedTime(new Date(now));
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/fixture.js')
      return route.fulfill({
        contentType: 'text/javascript; charset=utf-8',
        body: files.bundle,
      });
    if (url.pathname === '/fixture.css')
      return route.fulfill({ contentType: 'text/css; charset=utf-8', body: files.css });
    if (!url.pathname.startsWith('/api/v1/'))
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width"><title>Clinik OS</title><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>',
      });
    const call: Call = {
      method: route.request().method(),
      path: url.pathname.slice('/api/v1'.length),
      query: url.searchParams,
      body: route.request().postDataJSON() as unknown,
    };
    calls.push(call);
    await Promise.all([...holds].filter(({ match }) => match(call)).map(({ open }) => open));
    const reply = state.answer(call) ??
      (call.path === '/auth/me'
        ? {
            json: {
              user: {
                id: state.userId,
                email: 'staff@example.test',
                fullName: 'Synthetic Staff',
                isPlatformAdmin: false,
                emailVerifiedAt: now,
              },
              memberships: [
                ['a', 'Lotus Clinic', 'lotus'],
                ['b', 'Fern Clinic', 'fern'],
              ]
                .slice(0, clinics)
                .map(([organizationId, organizationName, organizationSlug]) => ({
                  organizationId,
                  organizationName,
                  organizationSlug,
                  status: 'active',
                  organizationStatus: 'active',
                  // Only an owner or an admin holds a role for the whole clinic.
                  roles: role.startsWith('org_')
                    ? [{ role, branchId: null }]
                    : ['main', 'west'].map((branch) => ({
                        role,
                        branchId: `${organizationId}-${branch}`,
                      })),
                })),
              patientProfiles: [],
            },
          }
        : call.path === '/auth/logout'
          ? { status: 204 }
          : (portalAnswer(call) ?? staffAnswer(call))) ?? {
        status: 404,
        json: { code: 'NOT_FOUND' },
      };
    // The page may have moved on while the reply was held back.
    await route.fulfill({ status: reply.status ?? 200, json: reply.json }).catch(() => undefined);
  });
  await page.goto(origin + path);
  return {
    page,
    calls,
    state,
    /** Holds matching requests back until the returned function runs. */
    hold(match: (call: Call) => boolean) {
      let release = () => {};
      const entry = { match, open: new Promise<void>((resolve) => (release = resolve)) };
      holds.add(entry);
      return () => {
        holds.delete(entry);
        release();
      };
    },
    visit: (to: string) =>
      page.evaluate((next) => (Reflect.get(window, 'visit') as (path: string) => void)(next), to),
  };
}
