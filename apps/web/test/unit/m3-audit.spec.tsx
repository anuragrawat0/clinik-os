// M3 audit probes (2026-12-14). Tests named FINDING assert the current (defective) behaviour so
// the audit evidence is reproducible; the fix for that finding must update them.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET, PUT } from '@/app/storage/[...key]/route';
import { problemMessage } from '@/lib/api-client/problems';

const fallback = 'Something went wrong. Please try again.';
const organization = '11111111-1111-4111-8111-111111111111';
const file = '22222222-2222-4222-8222-222222222222';
const upstream = vi.fn<typeof fetch>();

function sources(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    return statSync(path).isDirectory() ? sources(path) : path.endsWith('.ts') ? [path] : [];
  });
}

function invoke(method: 'GET' | 'PUT', key: string[], query = '?X-Amz-Signature=stub', size = '5') {
  const request = new NextRequest(`http://localhost/storage/${key.join('/')}${query}`, {
    method,
    ...(method === 'PUT' && { headers: { 'content-length': size }, body: '%PDF-' }),
  });
  return (method === 'GET' ? GET : PUT)(request, { params: Promise.resolve({ key }) });
}

describe('M3 audit: API problem codes reaching the UI (H-b)', () => {
  it('guards M3-F05: API problem codes have messages except for disconnected clients', () => {
    const emitted = new Set<string>();
    for (const path of sources(resolve(process.cwd(), '../api/src')))
      for (const [, code] of readFileSync(path, 'utf8').matchAll(/code: '([A-Z][A-Z0-9_]{2,})'/g))
        emitted.add(code);
    // The problem filter derives these when an exception carries no code.
    emitted.add('SERVICE_UNAVAILABLE');
    emitted.add('REQUEST_FAILED');
    expect(emitted.size).toBeGreaterThan(40);
    const unmapped = [...emitted].filter((code) => problemMessage({ code }) === fallback).sort();
    expect(unmapped).toEqual(['REQUEST_CLOSED']);
  });
});

describe('M3 audit: storage proxy (I, owner item 2)', () => {
  beforeEach(() => {
    upstream.mockReset();
    upstream.mockImplementation(async () => new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', upstream);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('guards M3-F02: a missing storage origin fails startup validation and blocks proxy traffic', async () => {
    vi.stubEnv('STORAGE_INTERNAL_ORIGIN', undefined);
    vi.stubEnv('STORAGE_BUCKET', 'clinik-files');
    const { storageProxyConfig } = await import('@clinik/shared');
    expect(() => storageProxyConfig(process.env)).toThrow(new Error('STORAGE_INTERNAL_ORIGIN'));
    const response = await invoke('GET', ['clinik-files', organization, file]);
    expect(response.status).toBe(503);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('guards M3-F02: a missing bucket fails startup validation and never uses a default', async () => {
    vi.stubEnv('STORAGE_INTERNAL_ORIGIN', 'http://storage.invalid:9000');
    vi.stubEnv('STORAGE_BUCKET', undefined);
    const { storageProxyConfig } = await import('@clinik/shared');
    expect(() => storageProxyConfig(process.env)).toThrow(new Error('STORAGE_BUCKET'));
    const response = await invoke('GET', ['clinik-files', organization, file]);
    expect(response.status).toBe(503);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('guards M3-F03: a refused connection logs only allowlisted diagnostics', async () => {
    vi.stubEnv('STORAGE_INTERNAL_ORIGIN', 'http://storage.invalid:9000');
    vi.stubEnv('STORAGE_BUCKET', 'clinik-files');
    upstream.mockRejectedValueOnce(
      Object.assign(new TypeError('fetch failed'), {
        cause: Object.assign(new Error('connect'), { code: 'ECONNREFUSED' }),
      }),
    );
    const response = await invoke('PUT', ['clinik-files', organization, file]);
    expect(response.status).toBe(502);
    expect(console.warn).toHaveBeenCalledExactlyOnceWith('Storage request refused', {
      step: 'proxy.fetch',
      method: 'PUT',
      errorClass: 'TypeError',
      code: 'ECONNREFUSED',
      systemCode: 'ECONNREFUSED',
      httpStatus: 502,
      s3ErrorName: null,
    });
  });

  it('guards: traversal, missing signature, oversize body and fixed upstream origin', async () => {
    vi.stubEnv('STORAGE_INTERNAL_ORIGIN', 'http://storage.invalid:9000');
    vi.stubEnv('STORAGE_BUCKET', 'clinik-files');
    for (const key of [
      ['clinik-files', '..', file],
      ['clinik-files', organization, '..'],
      ['..', 'clinik-files', organization, file],
      ['clinik-files', 'evil.example', file],
    ])
      expect((await invoke('GET', key)).status, key.join('/')).toBe(404);
    expect((await invoke('GET', ['clinik-files', organization, file], '')).status).toBe(403);
    expect(
      (await invoke('PUT', ['clinik-files', organization, file], '?X-Amz-Signature=s', '20971521'))
        .status,
    ).toBe(413);
    expect(upstream).not.toHaveBeenCalled();
    upstream.mockResolvedValueOnce(
      new Response('bytes', {
        status: 200,
        headers: {
          'content-type': 'text/html',
          'content-disposition': `attachment; filename="lab-report-${file}.pdf"`,
          'set-cookie': 'x=1',
        },
      }),
    );
    const response = await invoke(
      'GET',
      ['clinik-files', organization, file],
      '?X-Amz-Signature=s&x=http://evil.example/',
    );
    const target = new URL(String(upstream.mock.calls[0][0]));
    expect(target.origin).toBe('http://storage.invalid:9000');
    expect(response.headers.get('content-type')).toBe('application/octet-stream');
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(response.headers.get('cache-control')).toBe('no-store');
  });
});
