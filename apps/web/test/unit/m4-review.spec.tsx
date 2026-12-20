// Opus M4 · Slice 4 review probes (2026-12-14): D58 headers as Next applies them, and PHI hygiene
// of the telehealth and portal web code. Synthetic values only.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getPathMatch } from 'next/dist/shared/lib/router/utils/path-match';
import { PHASE_PRODUCTION_BUILD } from 'next/constants';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { problemMessage } from '@/lib/api-client/problems';
import config from '../../next.config';

afterEach(() => vi.unstubAllEnvs());

const src = fileURLToPath(new URL('../../src/', import.meta.url));

async function effectiveHeaders(path: string) {
  const rules = await config(PHASE_PRODUCTION_BUILD).headers!();
  const result = new Map<string, string>();
  for (const { source, headers } of rules)
    if (getPathMatch(source)(path)) for (const { key, value } of headers) result.set(key, value);
  return result;
}

function files(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

describe('M4 review: D58 headers', () => {
  it('relaxes frame-src and media only on the exact room and join documents, for the exact Daily origin', async () => {
    vi.stubEnv('DAILY_DOMAIN', 'R4-fixture.daily.co');
    const base = await effectiveHeaders('/login');
    const baseCsp = base.get('Content-Security-Policy')!;
    expect(baseCsp).not.toContain('frame-src');
    expect(baseCsp).toContain("frame-ancestors 'none'");
    for (const path of ['/o/r4/appointments/a1/room', '/portal/c1/visits/s1/join']) {
      const headers = await effectiveHeaders(path);
      expect(headers.get('Content-Security-Policy')).toBe(
        `${baseCsp}; frame-src https://r4-fixture.daily.co`,
      );
      expect(headers.get('Permissions-Policy')).toBe(
        'camera=(self "https://r4-fixture.daily.co"), microphone=(self "https://r4-fixture.daily.co"), geolocation=()',
      );
      expect(headers.get('X-Frame-Options')).toBe('DENY');
      expect(headers.get('Referrer-Policy')).toBe('same-origin');
    }
    for (const path of [
      '/portal',
      '/portal/c1/visits/s1',
      '/portal/c1/visits/s1/join/extra',
      '/o/r4/appointments/a1',
      '/o/r4/appointments/a1/room/extra',
      '/o/r4/today',
      '/invite/token',
      '/storage/x/y/z',
    ]) {
      const headers = await effectiveHeaders(path);
      expect(headers.get('Content-Security-Policy'), path).toBe(baseCsp);
      expect(headers.get('Permissions-Policy'), path).toBe(
        'camera=(), microphone=(), geolocation=()',
      );
    }
  });

  it.each([
    'r4.daily.co.attacker.test',
    '*.daily.co',
    'daily.co',
    'r4.daily.co:443',
    'r4.daily.co https://attacker.test',
    'r4.daily.co"',
  ])('refuses the hostile DAILY_DOMAIN %s', (domain) => {
    vi.stubEnv('DAILY_DOMAIN', domain);
    expect(() => config(PHASE_PRODUCTION_BUILD)).toThrow('DAILY_DOMAIN is invalid');
  });
});

describe('M4 review: web PHI hygiene', () => {
  const telehealth = [
    ...files(join(src, 'features/telehealth')),
    // M5 portal billing pages (app/portal/invoices) are scanned in m5-web.spec.tsx.
    ...files(join(src, 'app/portal')).filter((path) => !path.includes(join('portal', 'invoices'))),
    ...files(join(src, 'app/(workspace)/o/[orgSlug]/appointments/[appointmentId]/room')),
    join(src, 'features/patients/portal-invitation.tsx'),
  ];

  it('keeps video and portal data out of storage, titles and logs, and keeps the iframe minimal', () => {
    expect(telehealth.length).toBeGreaterThanOrEqual(8);
    let titles = 0;
    for (const path of telehealth) {
      const text = readFileSync(path, 'utf8');
      expect(text, path).not.toMatch(
        /localStorage|sessionStorage|document\.title|console\.|indexedDB|postMessage/,
      );
      for (const [, title] of text.matchAll(/metadata = { title: '([^']+)'/g)) {
        titles += 1;
        expect([
          'My video visits | Clinik OS',
          'Join video visit | Clinik OS',
          'Consultation room | Clinik OS',
        ]).toContain(title);
      }
    }
    expect(titles).toBe(3);
    const call = readFileSync(join(src, 'features/telehealth/call.tsx'), 'utf8');
    expect(call).toContain("const mediaPermissions = 'camera; microphone; autoplay; fullscreen'");
    expect(call).toContain('referrerPolicy="no-referrer"');
    expect(call).not.toMatch(/display-capture|clipboard|sandbox=/);
    expect(call).toMatch(/refetchInterval: visit\.canChat \? 3000 : false/);
  });

  it('maps every new M4 problem code to a specific message', () => {
    for (const code of [
      'DAILY_UNAVAILABLE',
      'VIDEO_WINDOW_CLOSED',
      'VIDEO_SESSION_UNAVAILABLE',
      'PATIENT_EMAIL_REQUIRED',
      'PATIENT_ALREADY_LINKED',
      'INVITATION_PENDING',
      'INVALID_CURSOR',
    ])
      expect(problemMessage({ code }, 'fallback'), code).not.toBe('fallback');
  });
});
