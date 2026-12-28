// Opus M4 · review of the owner browser-check fixes (2026-12-14). Chromium probes of fake-mode iframe
// gating, the End failure and retry UI, and the waiting countdown. Synthetic values only. Each `F4-…`
// id matches the "Browser-check fixes review" section of as-built/audits/2026-12-14-m4-review.md.
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { expect, type Browser, type Page } from '@playwright/test';
import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD } from 'next/constants';
import { afterAll, afterEach, beforeAll, describe, it, vi } from 'vitest';
import type { components } from '@/lib/api-client/schema';
import config from '../../next.config';
import { launchChromiumFixture, skipChromiumFixture } from './chromium-fixture';

type Schema = components['schemas'];
type Visit = Schema['VideoVisitDto'];
const origin = 'http://127.0.0.1:43195';
const id = (value: number) => `02000000-0000-4000-8000-${String(value).padStart(12, '0')}`;
const [org, appointment, session, branchId, userId] = Array.from({ length: 5 }, (_, i) =>
  id(i + 1),
);
const doctorPage = `/o/fixture/appointments/${appointment}/room`;
const patientPage = `/portal/${org}/visits/${session}/join`;
const dailyRoom = 'https://f4-review-fixture.daily.co/f4room?t=synthetic.f4.token';
const check = expect.configure({ timeout: 12_000 });

interface Fixture {
  visit: () => Partial<Visit>;
  end?: () => Promise<number>;
  roomUrl?: string | null;
}

describe.skipIf(skipChromiumFixture)('M4 browser-check fixes review (Chromium)', () => {
  let browser: Browser;
  let bundle: string;

  beforeAll(async () => {
    ({ browser, bundle } = await launchChromiumFixture('./m4-browser-fixture.tsx'));
  }, 60_000);
  afterAll(async () => browser?.close());

  async function open(path: string, fixture: Fixture, viewport = { width: 1280, height: 900 }) {
    const page: Page = await browser.newPage({ viewport });
    const requests: string[] = [];
    const calls: string[] = [];
    page.on('request', (request) => requests.push(request.url()));
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'mediaDevices', {
        value: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) },
      });
    });
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      const resource = url.pathname;
      const method = route.request().method();
      const reply = (json: unknown, status = 200) => route.fulfill({ status, json });
      if (resource === path)
        return route.fulfill({
          contentType: 'text/html; charset=utf-8',
          body: '<meta charset="utf-8"><main id="root"></main><script src="/fixture.js"></script>',
        });
      if (resource === '/fixture.js')
        return route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: bundle });
      if (resource.startsWith('/api/')) calls.push(`${method} ${resource}`);
      if (resource === '/api/v1/auth/me')
        return reply({
          user: {
            id: userId,
            email: 'synthetic-f4@example.test',
            fullName: 'Synthetic F4 Doctor',
            isPlatformAdmin: false,
            emailVerifiedAt: '2030-01-01T00:00:00.000Z',
          },
          memberships: [
            {
              organizationId: org,
              organizationName: 'Synthetic Clinic',
              organizationSlug: 'fixture',
              status: 'active',
              organizationStatus: 'active',
              roles: [{ role: 'doctor', branchId }],
            },
          ],
          patientProfiles: [],
        } satisfies Schema['MeResponseDto']);
      if (
        resource.endsWith('/video-session') ||
        resource === `/api/v1/portal/clinics/${org}/video-sessions/${session}`
      ) {
        const visit = {
          id: session,
          organizationId: org,
          clinic: 'Synthetic Clinic',
          branch: 'Synthetic Branch',
          timezone: 'Asia/Kolkata',
          startsAt: '2030-05-06T12:10:00.000Z',
          opensAt: '2030-05-06T12:00:00.000Z',
          closesAt: '2030-05-06T12:45:00.000Z',
          serverNow: '2030-05-06T12:15:00.000Z',
          state: 'ready',
          videoMode: 'fake',
          canStart: false,
          visitStarted: false,
          canChat: false,
          ...fixture.visit(),
        } satisfies Visit;
        return reply({ ...visit, canChat: visit.state === 'ready' || visit.state === 'live' });
      }
      if (resource.endsWith('/chart'))
        return reply({
          patientName: 'Synthetic Fixture',
          mrn: 'F4-FIXTURE',
          timezone: 'Asia/Kolkata',
          allergies: [],
          problems: [],
          medications: [],
          timeline: [],
          timelineNextCursor: null,
          labs: [],
          labsNextCursor: null,
          vitals: [],
        } satisfies Schema['ChartDto']);
      if (resource.endsWith('/messages'))
        return reply({
          items: [],
          nextCursor: null,
          hasMore: false,
        } satisfies Schema['ChatPageDto']);
      if (resource.endsWith('/token'))
        return reply({ roomUrl: fixture.roomUrl ?? null } satisfies Schema['VideoTokenDto']);
      if (resource.endsWith('/end') && fixture.end) {
        const status = await fixture.end();
        return status === 204
          ? route.fulfill({ status })
          : reply({ code: 'DAILY_UNAVAILABLE' }, status);
      }
      return reply({ code: 'NOT_FOUND' }, 404);
    });
    await page.goto(origin + path);
    return { page, requests, calls };
  }

  it('F4-W1 fake mode never mounts the Daily iframe or requests any daily.co URL, even when a token URL is returned', async () => {
    for (const path of [doctorPage, patientPage]) {
      const { page, requests } = await open(path, { visit: () => ({}), roomUrl: dailyRoom });
      try {
        await page.getByRole('button', { name: 'Join video' }).click();
        await check(page.getByText('Video unavailable (test mode)')).toBeVisible();
        await check(page.locator('iframe')).toHaveCount(0);
        await page.waitForTimeout(500);
        expect(requests.filter((url) => /daily\.co/i.test(new URL(url).hostname))).toEqual([]);
        expect(requests.every((url) => url.startsWith(origin))).toBe(true);
      } finally {
        await page.close();
      }
    }
    // Control: real mode with the same token response mounts the iframe for that exact URL.
    const { page, requests } = await open(patientPage, {
      visit: () => ({ videoMode: 'daily' }),
      roomUrl: dailyRoom,
    });
    try {
      await page.getByRole('button', { name: 'Join video' }).click();
      await check(page.locator('iframe')).toHaveAttribute('src', dailyRoom);
      await check(page.getByText('Video unavailable (test mode)')).toHaveCount(0);
      await check.poll(() => requests.some((url) => url.startsWith(dailyRoom))).toBe(true);
    } finally {
      await page.close();
    }
  }, 60_000);

  it('F4-W2 End failures show the retry message and never success; the retry is single-flight and confirms only after 204', async () => {
    let state: Visit['state'] = 'live';
    const outcomes = [503, 503, 204];
    let endCalls = 0;
    let release: () => void = () => {};
    const { page, calls } = await open(doctorPage, {
      visit: () => ({ state }),
      end: async () => {
        endCalls += 1;
        state = 'ended';
        await new Promise<void>((resolve) => {
          release = resolve;
          setTimeout(resolve, 1500);
        });
        return outcomes[endCalls - 1];
      },
    });
    const endButton = page.getByRole('button', { name: 'End call' });
    const failure = page.getByText(
      'The provider could not close the room. Select End call again to retry.',
    );
    try {
      await check(endButton).toBeEnabled();
      await endButton.dblclick();
      await check(endButton).toBeDisabled();
      await endButton.click({ force: true });
      release();
      await check(failure).toBeVisible();
      expect(endCalls).toBe(1);
      await check(page.getByText('New joins are closed.')).toBeVisible();
      await check(page.getByText('The call has ended.')).toHaveCount(0);
      await check(endButton).toBeEnabled();

      await endButton.click();
      await check(failure).toBeVisible();
      await check.poll(() => endCalls).toBe(2);
      await check(page.getByText('The call has ended.')).toHaveCount(0);

      await endButton.click();
      await check(page.getByText('The call has ended.')).toBeVisible();
      await check(endButton).toHaveCount(0);
      await check(failure).toHaveCount(0);
      expect(endCalls).toBe(3);
      expect(calls.filter((call) => call.endsWith('/end'))).toHaveLength(3);
    } finally {
      await page.close();
    }
  }, 60_000);

  it('F4-W3 reopening an ended visit shows the ended message without an End call button', async () => {
    let endCalls = 0;
    const { page } = await open(doctorPage, {
      visit: () => ({ state: 'ended' }),
      end: async () => {
        endCalls += 1;
        return 204;
      },
    });
    try {
      await check(page.getByText('This call has ended', { exact: true })).toBeVisible();
      await check(page.getByRole('button', { name: 'End call' })).toHaveCount(0);
      expect(endCalls).toBe(0);
    } finally {
      await page.close();
    }
  }, 60_000);

  it('F4-W4 the countdown shows days and hours for long waits, mm:ss under an hour, uses real elapsed time across DST, and does not overflow at 320 px', async () => {
    const cases: { now: string; opens: string; zone: string; text: RegExp; label?: RegExp }[] = [
      {
        now: '2030-05-06T11:00:00.000Z',
        opens: '2030-05-06T11:00:05.000Z',
        zone: 'UTC',
        text: /^Opens in 00:0\d$/,
      },
      {
        now: '2030-05-06T11:00:00.000Z',
        opens: '2030-05-06T11:59:59.000Z',
        zone: 'UTC',
        text: /^Opens in 59:[45]\d$/,
      },
      {
        now: '2030-05-06T11:00:00.000Z',
        opens: '2030-05-06T12:00:20.000Z',
        zone: 'UTC',
        text: /^Opens in 1 h 0 min$/,
      },
      {
        now: '2030-05-06T11:00:00.000Z',
        opens: '2030-05-07T10:59:50.000Z',
        zone: 'UTC',
        text: /^Opens in 23 h 59 min$/,
      },
      {
        now: '2030-05-06T11:00:00.000Z',
        opens: '2030-05-07T11:00:30.000Z',
        zone: 'UTC',
        text: /^Opens in 1 day 0 h$/,
      },
      {
        now: '2030-05-06T11:00:00.000Z',
        opens: '2030-05-08T14:10:00.000Z',
        zone: 'UTC',
        text: /^Opens in 2 days 3 h$/,
      },
      // Spring forward in New York: 12:00 EST to 12:00 EDT next day is 23 real hours.
      {
        now: '2030-03-09T17:00:00.000Z',
        opens: '2030-03-10T16:00:30.000Z',
        zone: 'America/New_York',
        text: /^Opens in 23 h 0 min$/,
        label: /Mar 10, 2030, 12:00\sPM · America\/New_York/,
      },
      // Fall back: 12:00 EDT to 12:00 EST next day is 25 real hours.
      {
        now: '2030-11-02T16:00:00.000Z',
        opens: '2030-11-03T17:00:30.000Z',
        zone: 'America/New_York',
        text: /^Opens in 1 day 1 h$/,
        label: /Nov 3, 2030, 12:00\sPM · America\/New_York/,
      },
      // Branch zones east of UTC with a date change: 23:45 UTC is 05:15 next day in Kolkata, 12:30 in Chatham (UTC+12:45 in May).
      {
        now: '2030-05-06T23:00:00.000Z',
        opens: '2030-05-06T23:45:00.000Z',
        zone: 'Asia/Kolkata',
        text: /^Opens in 4[45]:\d\d$/,
        label: /May 7, 2030, 5:15\sAM · Asia\/Kolkata/,
      },
      {
        now: '2030-05-06T23:00:00.000Z',
        opens: '2030-05-06T23:45:00.000Z',
        zone: 'Pacific/Chatham',
        text: /^Opens in 4[45]:\d\d$/,
        label: /May 7, 2030, 12:30\sPM · Pacific\/Chatham/,
      },
      {
        now: '2030-05-06T11:00:00.000Z',
        opens: '2030-08-14T11:00:30.000Z',
        zone: 'UTC',
        text: /^Opens in 100 days 0 h$/,
      },
    ];
    for (const item of cases) {
      const { page } = await open(
        patientPage,
        {
          visit: () => ({
            state: 'waiting',
            serverNow: item.now,
            opensAt: item.opens,
            timezone: item.zone,
          }),
        },
        { width: 320, height: 640 },
      );
      try {
        const countdown = page.getByText(/^Opens in /);
        await check(countdown, item.opens).toHaveText(item.text);
        if (item.label) await check(page.getByText(item.label)).toBeVisible();
        const overflow = await page.evaluate(() => {
          const time = document.querySelector('time')!.getBoundingClientRect();
          const card = document.querySelector('[aria-label="Video call"]')!.getBoundingClientRect();
          return {
            page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            right: time.right - card.right,
          };
        });
        expect(overflow.page, item.opens).toBeLessThanOrEqual(0);
        expect(overflow.right, item.opens).toBeLessThanOrEqual(0);
      } finally {
        await page.close();
      }
    }
  }, 120_000);
});

describe('M4 browser-check fixes review: host template', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('F4-W5 an unedited .env.host.example builds the web config in dev and production with Daily frames blocked', async () => {
    const template = parseEnv(
      readFileSync(new URL('../../../../.env.host.example', import.meta.url), 'utf8'),
    ) as Record<string, string>;
    for (const [key, value] of Object.entries(template)) vi.stubEnv(key, value);
    for (const phase of [PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD]) {
      const rules = await config(phase).headers!();
      const room = rules.find(({ source }) => source.includes('room'));
      expect(JSON.stringify(rules)).not.toContain('daily.co');
      expect(room?.headers.map(({ value }) => value).join(' ')).toContain("frame-src 'none'");
    }
    vi.stubEnv('DAILY_MODE', 'real');
    expect(() => config(PHASE_PRODUCTION_BUILD)).toThrow('DAILY_DOMAIN is required');
  });
});
