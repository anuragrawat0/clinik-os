// Chart pages, the patient's name and End call (D72) with the real stylesheet. Synthetic data only.
import { expect, type Browser, type Page } from '@playwright/test';
import { afterAll, afterEach, beforeAll, describe, expect as check, it } from 'vitest';
import type { components } from '@/lib/api-client/schema';
import { launchChromiumFixture, skipChromiumFixture } from './chromium-fixture';

type Schema = components['schemas'];
type Lab = Schema['ChartObservationDto'];
type ChartVisit = Schema['ChartEncounterDto'];

const origin = 'http://clinik.test';
const id = (value: number) => `07200000-0000-4000-8000-${String(value).padStart(12, '0')}`;
const [org, branchId, userId, patientId, appointmentId, sessionId, encounterId] = Array.from(
  { length: 7 },
  (_, index) => id(index + 1),
);
const api = `/api/v1/orgs/${org}`;
const now = '2026-12-24T04:45:00.000Z';
const day = (back: number) => new Date(Date.parse(now) - back * 86_400_000).toISOString();

const lab = (n: number): Lab => ({
  id: id(1_000 + n),
  encounterId: null,
  testId: null,
  code: '4548-4',
  display: `Synthetic result ${n}`,
  valueNumeric: String(n),
  valueText: null,
  unit: '%',
  referenceLow: null,
  referenceHigh: null,
  interpretation: null,
  status: 'final',
  errorReason: null,
  effectiveAt: day(n),
  releasedAt: null,
  fileId: null,
  timezone: null,
});
const pastVisit = (n: number): ChartVisit => ({
  id: id(2_000 + n),
  patientId: patientId!,
  doctorId: null,
  branchId: null,
  appointmentId: null,
  encounterType: 'imported',
  status: 'closed',
  startedAt: day(n),
  endedAt: null,
  closedAt: null,
  timezone: null,
  externalProviderName: null,
  externalFacilityName: `Synthetic facility ${n}`,
});
const roomUrl = 'https://synthetic.daily.co/room';
const range = <T,>(count: number, make: (n: number) => T) =>
  Array.from({ length: count }, (_, index) => make(index + 1));

const videoVisit: Schema['VideoVisitDto'] = {
  id: sessionId!,
  organizationId: org!,
  clinic: 'Lotus Clinic',
  branch: 'Main',
  timezone: 'Asia/Kolkata',
  startsAt: now,
  opensAt: '2026-12-24T04:35:00.000Z',
  closesAt: '2026-12-24T05:30:00.000Z',
  serverNow: now,
  state: 'live',
  videoMode: 'daily',
  canStart: false,
  canChat: true,
  visitStarted: false,
};

const patientName = 'Synthetic Marigold';
const visitWorkspace = (name: string): Schema['WorkspaceDto'] => ({
  id: encounterId!,
  patientId: patientId!,
  doctorId: null,
  branchId: branchId!,
  appointmentId: appointmentId!,
  encounterType: 'video',
  status: 'open',
  startedAt: now,
  endedAt: null,
  closedAt: null,
  timezone: 'Asia/Kolkata',
  patientName: name,
  mrn: 'MRN-000214',
  canAuthor: false,
  draft: null,
  currentNote: null,
});

/** Serves a chart in pages of 20. A cursor is the number of records before the page. */
function chartServer(labs: Lab[], visits: ChartVisit[]) {
  const page = <T,>(rows: T[], from: number) => ({
    items: rows.slice(from, from + 20),
    nextCursor: rows.length > from + 20 ? String(from + 20) : null,
  });
  return {
    labs,
    visits,
    patientName,
    video: { ...videoVisit },
    chart(): Schema['ChartDto'] {
      const [firstLabs, firstVisits] = [page(this.labs, 0), page(this.visits, 0)];
      return {
        patientName: this.patientName,
        mrn: 'MRN-000214',
        timezone: 'Asia/Kolkata',
        allergies: range(30, (n) => ({
          id: id(3_000 + n),
          substanceDisplay: `Allergen ${n}.`,
          status: 'active' as const,
        })),
        problems: range(30, (n) => ({
          id: id(4_000 + n),
          encounterId: null,
          codeSystem: 'snomed' as const,
          code: String(n),
          display: `Problem ${n}.`,
          abatementDate: null,
          clinicalStatus: 'active' as const,
          verificationStatus: 'confirmed' as const,
          canCorrect: false,
        })),
        medications: range(30, (n) => ({
          id: id(5_000 + n),
          status: 'active' as const,
          signedAt: now,
          notes: null,
          items: [{ id: id(6_000 + n), medicationDisplay: `Medicine ${n}.`, refills: 0 }],
        })),
        timeline: firstVisits.items,
        timelineNextCursor: firstVisits.nextCursor,
        labs: firstLabs.items,
        labsNextCursor: firstLabs.nextCursor,
        vitals: [],
      };
    },
    older(path: string, cursor: string | null) {
      check(cursor).toMatch(/^\d+$/);
      return path.endsWith('/lab-results')
        ? page(this.labs, Number(cursor))
        : page(this.visits, Number(cursor));
    },
  };
}

describe.skipIf(skipChromiumFixture)('chart pages in Chromium', { timeout: 20_000 }, () => {
  let browser: Browser;
  let bundle: string;
  let css: string;
  const pages: Page[] = [];

  beforeAll(async () => {
    ({ browser, bundle, css } = await launchChromiumFixture('./m8-chart-fixture.tsx'));
  }, 90_000);
  afterEach(async () => {
    await Promise.all(pages.splice(0).map((page) => page.close()));
  });
  afterAll(async () => {
    await browser?.close();
  });

  async function open(
    path: string,
    server: ReturnType<typeof chartServer>,
    { width = 1440, height = 900 } = {},
  ) {
    const reads: string[] = [];
    const failures: string[] = [];
    const frames: string[] = [];
    const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce' });
    pages.push(page);
    page.setDefaultTimeout(5_000);
    await page.clock.setFixedTime(new Date(now));
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      const reply = (json: unknown, status = 200) => route.fulfill({ status, json });
      if (url.href === roomUrl) {
        frames.push(url.href);
        return route.fulfill({ contentType: 'text/html', body: '<title>Synthetic call</title>' });
      }
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/fixture.js')
        return route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: bundle });
      if (url.pathname === '/fixture.css')
        return route.fulfill({ contentType: 'text/css; charset=utf-8', body: css });
      if (!url.pathname.startsWith('/api/'))
        return route.fulfill({
          contentType: 'text/html; charset=utf-8',
          body: '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width"><title>Clinik OS</title><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>',
        });
      if (url.pathname === '/api/v1/auth/me')
        return reply({
          user: {
            id: userId,
            email: 'staff@example.test',
            fullName: 'Synthetic Staff',
            isPlatformAdmin: false,
            emailVerifiedAt: now,
          },
          memberships: [
            {
              organizationId: org,
              organizationName: 'Lotus Clinic',
              organizationSlug: 'lotus',
              status: 'active',
              organizationStatus: 'active',
              roles: [{ role: 'doctor', branchId }],
            },
          ],
          patientProfiles: [],
        });
      if (url.pathname.endsWith('/video-session')) return reply(server.video);
      if (url.pathname.endsWith('/token')) return reply({ roomUrl });
      if (url.pathname.endsWith('/end')) {
        if (failures.shift()) return reply({ code: 'DAILY_UNAVAILABLE' }, 503);
        server.video = { ...server.video, state: 'ended', canChat: false };
        return route.fulfill({ status: 204 });
      }
      if (url.pathname === `${api}/encounters/${encounterId}`)
        return reply(visitWorkspace(server.patientName));
      if (url.pathname.endsWith('/messages'))
        return reply({ items: [], nextCursor: null, hasMore: false });
      if (url.pathname.includes('/chart')) {
        reads.push(url.pathname.slice(api.length) + url.search);
        if (failures.length && url.pathname.endsWith(failures[0]!)) {
          failures.shift();
          return reply({ code: 'SERVICE_UNAVAILABLE' }, 503);
        }
        return url.pathname.endsWith('/chart')
          ? reply(server.chart())
          : reply(server.older(url.pathname, url.searchParams.get('cursor')));
      }
      if (url.pathname.includes('/allergies')) return reply(server.chart().allergies[0], 201);
      return reply({ code: 'NOT_FOUND' }, 404);
    });
    await page.goto(origin + path);
    return { page, reads, failures, frames };
  }

  type Place = readonly [name: string, path: string, reads: string];
  const places: Place[] = [
    ['patient chart', `/o/lotus/patients/${patientId}/chart`, `/patients/${patientId}/chart`],
    [
      'video side panel',
      `/o/lotus/appointments/${appointmentId}/room`,
      `/video-sessions/${sessionId}/chart`,
    ],
  ];
  const card = (page: Page, title: string) =>
    page
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: title, exact: true }) })
      .last();

  async function show(place: Place, server: ReturnType<typeof chartServer>) {
    const opened = await open(place[1], server);
    if (place[0] === 'video side panel') await opened.page.getByText('View full chart').click();
    await expect(card(opened.page, 'Labs')).toBeVisible();
    return opened;
  }

  it.each(places)('shows older results and visits on request in the %s', async (...place) => {
    const { page, reads } = await show(place, chartServer(range(45, lab), range(41, pastVisit)));
    const base = place[2];
    const labs = card(page, 'Labs');
    const visits = card(page, 'Encounter timeline');
    await expect(labs.getByRole('listitem')).toHaveCount(20);
    await expect(visits.getByRole('listitem')).toHaveCount(20);
    await expect(labs.getByRole('status')).toHaveText(
      'Showing the latest 20 lab results. Older results exist.',
    );
    await expect(visits.getByRole('status')).toHaveText(
      'Showing the latest 20 visits. Older visits exist.',
    );
    // Every page is an audited read, so none happens before the doctor asks.
    check(reads).toEqual([base]);

    await labs.getByRole('button', { name: 'Show older results' }).click();
    await expect(labs.getByRole('listitem')).toHaveCount(40);
    await expect(labs.getByRole('status')).toHaveText(
      'Showing the latest 40 lab results. Older results exist.',
    );
    await labs.getByRole('button', { name: 'Show older results' }).click();
    await expect(labs.getByRole('listitem')).toHaveCount(45);
    await expect(labs.getByRole('status')).toHaveText('All 45 lab results are shown.');
    await expect(labs.getByRole('button', { name: 'Show older results' })).toHaveCount(0);
    await visits.getByRole('button', { name: 'Show older visits' }).click();
    await visits.getByRole('button', { name: 'Show older visits' }).click();
    await expect(visits.getByRole('listitem')).toHaveCount(41);
    await expect(visits.getByRole('status')).toHaveText('All 41 visits are shown.');
    check(await labs.getByRole('listitem').locator('strong').allTextContents()).toEqual(
      range(45, (n) => `Synthetic result ${n}`),
    );
    check(reads).toEqual([
      base,
      `${base}/lab-results?cursor=20`,
      `${base}/lab-results?cursor=40`,
      `${base}/visits?cursor=20`,
      `${base}/visits?cursor=40`,
    ]);
  });

  it.each(places)('says nothing about older records in a short %s', async (...place) => {
    const { page } = await show(place, chartServer(range(20, lab), range(3, pastVisit)));
    await expect(card(page, 'Labs').getByRole('listitem')).toHaveCount(20);
    await expect(card(page, 'Labs').getByRole('status')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Show older/ })).toHaveCount(0);
  });

  it.each(places)('lists every allergy, problem and medication in the %s', async (...place) => {
    const { page } = await show(place, chartServer(range(45, lab), range(45, pastVisit)));
    await expect(page.getByLabel('Allergy banner').getByRole('listitem')).toHaveText(
      range(30, (n) => `Allergen ${n}.`),
    );
    await expect(card(page, 'Allergy history').getByRole('listitem')).toHaveCount(30);
    await expect(card(page, 'Problems').getByRole('listitem')).toHaveCount(30);
    for (const n of [1, 20, 21, 30])
      await expect(card(page, 'Active medications').getByText(`Medicine ${n}.`)).toBeVisible();
  });

  it('keeps what it shows when an older page fails, and reads that page again', async () => {
    const { page, reads, failures } = await show(
      places[0]!,
      chartServer(range(45, lab), range(3, pastVisit)),
    );
    const labs = card(page, 'Labs');
    await labs.getByRole('button', { name: 'Show older results' }).click();
    await expect(labs.getByRole('listitem')).toHaveCount(40);
    failures.push('/lab-results');
    await labs.getByRole('button', { name: 'Show older results' }).click();
    await expect(labs.getByRole('alert')).toBeVisible();
    await expect(labs.getByRole('listitem')).toHaveCount(40);
    await expect(labs.getByRole('status')).toContainText('Older results exist.');
    await labs.getByRole('button', { name: 'Show older results' }).click();
    await expect(labs.getByRole('listitem')).toHaveCount(45);
    await expect(labs.getByRole('alert')).toHaveCount(0);
    check(reads.slice(-2)).toEqual([
      `/patients/${patientId}/chart/lab-results?cursor=40`,
      `/patients/${patientId}/chart/lab-results?cursor=40`,
    ]);
  });

  const identities: [name: string, path: string][] = [
    ['patient chart', places[0]![1]],
    ['visit workspace', `/o/lotus/encounters/${encounterId}`],
    ['video side panel', places[1]![1]],
  ];

  it.each(identities)('shows the name beside the MRN in the %s only', async (_name, path) => {
    const logs: string[] = [];
    const { page } = await open(path, chartServer([], []));
    page.on('console', (message) => logs.push(message.text()));
    const name = page.getByText(patientName, { exact: true });
    // The side panel shows it without opening the full chart.
    await expect(name).toBeVisible();
    await expect(name.locator('..')).toContainText(`${patientName} · MRN-000214`);
    await page.reload();
    await expect(name).toBeVisible();
    const elsewhere = await page.evaluate(async () =>
      JSON.stringify([
        document.title,
        location.href,
        document.cookie,
        { ...localStorage },
        { ...sessionStorage },
        history.state,
        await indexedDB.databases(),
      ]),
    );
    check(elsewhere).toContain('Clinik OS');
    check(elsewhere + logs.join()).not.toMatch(/Marigold/);
  });

  it.each(identities)('wraps a long name at 360 px in the %s', async (_name, path) => {
    const server = chartServer([], []);
    const long = `Synthetic${'marigold'.repeat(12)} Fernsby${'worthington'.repeat(9)}`;
    server.patientName = long;
    const { page } = await open(path, server, { width: 360, height: 740 });
    const name = page.getByText(long, { exact: true });
    await expect(name).toBeVisible();
    const box = await name.evaluate((element) => {
      const lines = [...element.getClientRects()];
      const clipped = [];
      for (let node: Element | null = element; node; node = node.parentElement)
        if (node.scrollWidth > node.clientWidth && getComputedStyle(node).display !== 'inline')
          clipped.push(node.tagName);
      return {
        lines: lines.length,
        left: Math.min(...lines.map((line) => line.left)),
        right: Math.max(...lines.map((line) => line.right)),
        clipped,
      };
    });
    check(box.lines).toBeGreaterThan(2);
    check(box.left).toBeGreaterThanOrEqual(0);
    check(box.right).toBeLessThanOrEqual(360);
    check(box.clipped).toEqual([]);
  });

  async function joinCall(width: number, height: number) {
    const server = chartServer(range(20, lab), range(20, pastVisit));
    const opened = await open(places[1]![1], server, { width, height });
    const { page } = opened;
    await page.getByRole('button', { name: 'Join video' }).click();
    const frame = page.locator('iframe');
    await expect(frame).toHaveAttribute('src', roomUrl);
    await page.getByText('View full chart').click();
    await expect(card(page, 'Labs')).toBeVisible();
    const first = (await frame.elementHandle())!;
    await first.evaluate((element) => {
      const seen = Object.assign(window, { moves: 0 });
      new MutationObserver((changes) => {
        for (const { addedNodes, removedNodes } of changes)
          for (const node of [...addedNodes, ...removedNodes])
            if (node.contains(element)) seen.moves++;
      }).observe(document.body, { childList: true, subtree: true });
    });
    return {
      ...opened,
      server,
      end: page.getByRole('button', { name: 'End call' }),
      place: () => frame.boundingBox(),
      async untouched() {
        check(await frame.evaluate((element, old) => element === old, first)).toBe(true);
        check(await page.evaluate(() => Reflect.get(window, 'moves'))).toBe(0);
        check(opened.frames).toEqual([roomUrl]);
      },
    };
  }

  it.each([
    [1440, 900],
    [1024, 768],
    [1440, 480],
  ])('keeps End call in view while the side panel scrolls at %i by %i px', async (w, h) => {
    const { page, end, untouched } = await joinCall(w, h);
    const max = await page.evaluate(
      () => document.documentElement.scrollHeight - window.innerHeight,
    );
    check(max).toBeGreaterThan(400);
    for (const top of [0, max / 2, max]) {
      await page.evaluate((to) => window.scrollTo(0, to), top);
      await expect(end).toBeInViewport({ ratio: 1 });
      // Nothing covers it.
      await end.click({ trial: true });
    }
    await untouched();
  });

  it('never moves the video when End call fails, disappears or returns', async () => {
    const { page, server, end, place, failures, untouched } = await joinCall(1440, 900);
    await page.evaluate(() => window.scrollTo(0, 600));
    const before = await place();
    failures.push('end');
    await end.click();
    const alert = page.getByText(
      'The provider could not close the room. Select End call again to retry.',
    );
    await expect(alert).toBeInViewport({ ratio: 1 });
    check(await place()).toEqual(before);
    await expect(end).toBeEnabled();
    await untouched();
    await end.click();
    await expect(page.getByText('The call has ended.')).toBeVisible();
    await expect(end).toHaveCount(0);
    check(server.video.state).toBe('ended');
  });

  it('keeps the video in place when the room stops offering End call', async () => {
    const { server, end, place, untouched } = await joinCall(1440, 900);
    const before = await place();
    server.video = { ...server.video, canChat: false };
    await expect(end).toHaveCount(0);
    check(await place()).toEqual(before);
    await untouched();
  });

  it('starts older pages again when a refreshed chart ends at another record', async () => {
    const server = chartServer(range(45, lab), range(3, pastVisit));
    const { page } = await show(places[0]!, server);
    const labs = card(page, 'Labs');
    await labs.getByRole('button', { name: 'Show older results' }).click();
    await expect(labs.getByRole('listitem')).toHaveCount(40);
    // Two results arrive. The mock cursor counts records, so give the new chart its own.
    server.labs = [lab(-1), lab(0), ...server.labs];
    const chart = server.chart.bind(server);
    server.chart = () => ({ ...chart(), labsNextCursor: '020' });
    await page.getByRole('button', { name: 'Add allergy' }).click();
    await page.getByLabel('Allergen').fill('Synthetic allergen');
    await page.getByRole('button', { name: 'Save allergy' }).click();
    await expect(labs.getByRole('listitem')).toHaveCount(20);
    await expect(labs.getByRole('status')).toContainText('Showing the latest 20');
    await labs.getByRole('button', { name: 'Show older results' }).click();
    await expect(labs.getByRole('listitem')).toHaveCount(40);
    check(await labs.getByRole('listitem').locator('strong').allTextContents()).toEqual(
      range(40, (n) => `Synthetic result ${n - 2}`),
    );
  });

  /** Reads the chart again, as the browser does when it is back online. The frozen clock moves on. */
  async function refresh(page: Page, minutes: number) {
    await page.clock.setFixedTime(new Date(Date.parse(now) + minutes * 60_000));
    await page.evaluate(() => {
      window.dispatchEvent(new Event('offline'));
      window.dispatchEvent(new Event('online'));
    });
  }

  it.each(places)(
    'drops older pages after a refresh that ends at the same record in the %s',
    async (...place) => {
      const server = chartServer(range(45, lab), range(45, pastVisit));
      const { page, reads, failures } = await show(place, server);
      const base = place[2];
      const labs = card(page, 'Labs');
      const visits = card(page, 'Encounter timeline');
      await labs.getByRole('button', { name: 'Show older results' }).click();
      await visits.getByRole('button', { name: 'Show older visits' }).click();
      await expect(labs.getByRole('listitem')).toHaveCount(40);
      await expect(visits.getByRole('listitem')).toHaveCount(40);
      check(reads).toHaveLength(3);

      // Older records change. The first page and its cursor do not.
      server.labs = server.labs.map((row, index) =>
        index === 24 ? { ...row, display: 'Corrected result' } : row,
      );
      server.visits = server.visits.filter((_, index) => index !== 24);
      // Until a refresh succeeds, the older pages still belong to the chart on screen.
      failures.push('/chart', '/chart');
      await refresh(page, 1);
      await expect.poll(() => failures.length, { timeout: 5_000 }).toBeLessThan(2);
      failures.length = 0;
      await expect(labs.getByRole('listitem')).toHaveCount(40);

      reads.length = 0;
      await refresh(page, 2);
      await expect(labs.getByRole('listitem')).toHaveCount(20);
      await expect(visits.getByRole('listitem')).toHaveCount(20);
      await expect(labs.getByRole('status')).toHaveText(
        'Showing the latest 20 lab results. Older results exist.',
      );
      // Nothing older is read, and audited, until the doctor asks again.
      await page.waitForTimeout(300);
      check([...new Set(reads)]).toEqual([base]);

      await labs.getByRole('button', { name: 'Show older results' }).click();
      await visits.getByRole('button', { name: 'Show older visits' }).click();
      await expect(labs.getByText('Corrected result')).toBeVisible();
      await expect(labs.getByText('Synthetic result 25', { exact: true })).toHaveCount(0);
      await expect(visits.getByText('Synthetic facility 25')).toHaveCount(0);
      check(reads.slice(-2)).toEqual([`${base}/lab-results?cursor=20`, `${base}/visits?cursor=20`]);
    },
  );

  it.each([
    [1440, 400],
    [1024, 400],
    [1024, 768],
  ])('shows the whole End call error in the sticky card at %i by %i px', async (w, h) => {
    const { page, end, place, failures, untouched } = await joinCall(w, h);
    const max = await page.evaluate(
      () => document.documentElement.scrollHeight - window.innerHeight,
    );
    check(max).toBeGreaterThan(400);
    await page.evaluate((to) => window.scrollTo(0, to), max / 2);
    const before = await place();
    failures.push('end');
    await end.click();
    const alert = page.getByRole('alert').filter({ hasText: 'The provider could not close' });
    await expect(alert).toBeVisible();
    /** Space left around the message, and whether each line is on top of what is behind it. */
    const measure = () =>
      alert.evaluate((element) => {
        const box = element.getBoundingClientRect();
        const text = document.createRange();
        text.selectNodeContents(element);
        const lines = [...text.getClientRects()];
        return {
          room: Math.min(
            box.top,
            box.left,
            window.innerWidth - box.right,
            window.innerHeight - box.bottom,
          ),
          inside: Math.min(
            ...lines.flatMap((line) => [
              line.top - box.top,
              line.left - box.left,
              box.right - line.right,
              box.bottom - line.bottom,
            ]),
          ),
          covered: lines.filter((line) =>
            [line.left + 1, line.right - 1].some((x) => {
              const hit = document.elementFromPoint(x, line.top + line.height / 2);
              return !hit || !element.contains(hit);
            }),
          ).length,
        };
      });
    const visible = async () => {
      const { room, inside, covered } = await measure();
      check(room).toBeGreaterThanOrEqual(4);
      check(inside).toBeGreaterThanOrEqual(0);
      check(covered).toBe(0);
      check(await place()).toEqual(before);
      await expect(end).toBeInViewport({ ratio: 1 });
      await end.click({ trial: true });
    };
    await visible();
    // Fonts are wider on some systems. The message then takes another line, still in view.
    await page.addStyleTag({ content: '[role="alert"] { letter-spacing: 1.5px }' });
    await visible();
    await untouched();
  });
});
