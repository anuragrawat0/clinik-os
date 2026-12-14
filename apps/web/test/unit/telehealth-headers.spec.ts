import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD } from 'next/constants';
import { afterEach, expect, it, vi } from 'vitest';
import config from '../../next.config';

afterEach(() => vi.unstubAllEnvs());

it.each([PHASE_PRODUCTION_BUILD, PHASE_DEVELOPMENT_SERVER])(
  'scopes Daily and device permissions in %s',
  async (phase) => {
    vi.stubEnv('DAILY_DOMAIN', 'fixture.daily.co');
    const rules = await config(phase).headers!();
    const media = rules.filter(({ headers }) =>
      headers.some(({ value }) => value.includes('fixture.daily.co')),
    );
    expect(media.map(({ source }) => source)).toEqual([
      '/o/:orgSlug/appointments/:appointmentId/room',
      '/portal/:clinicId/visits/:sessionId/join',
    ]);
    for (const { headers } of media) {
      expect(
        headers
          .find(({ key }) => key === 'Content-Security-Policy')
          ?.value.split('; ')
          .at(-1),
      ).toBe('frame-src https://fixture.daily.co');
      expect(headers.find(({ key }) => key === 'Permissions-Policy')?.value).toBe(
        'camera=(self "https://fixture.daily.co"), microphone=(self "https://fixture.daily.co"), geolocation=()',
      );
    }
    expect(rules[0].headers.find(({ key }) => key === 'Permissions-Policy')?.value).toBe(
      'camera=(), microphone=(), geolocation=()',
    );
  },
);

it('allows local device checks in fake mode and rejects a malformed host without echoing it', async () => {
  vi.stubEnv('DAILY_DOMAIN', '');
  const rules = await config(PHASE_PRODUCTION_BUILD).headers!();
  expect(rules[1].headers.map(({ value }) => value).join(' ')).toContain("frame-src 'none'");
  vi.stubEnv('DAILY_DOMAIN', 'unsafe.example/path');
  expect(() => config(PHASE_PRODUCTION_BUILD)).toThrow('DAILY_DOMAIN is invalid');
});

it('blocks Daily frames in explicit fake mode even with a configured hostname', async () => {
  vi.stubEnv('DAILY_MODE', 'fake');
  vi.stubEnv('DAILY_DOMAIN', 'fixture.daily.co');
  const rules = await config(PHASE_PRODUCTION_BUILD).headers!();
  expect(rules[1].headers.map(({ value }) => value).join(' ')).toContain("frame-src 'none'");
  expect(JSON.stringify(rules)).not.toContain('fixture.daily.co');
  vi.stubEnv('DAILY_MODE', 'real');
  vi.stubEnv('DAILY_DOMAIN', '');
  expect(() => config(PHASE_PRODUCTION_BUILD)).toThrow('DAILY_DOMAIN is required');
});
