// M3b review probes (Opus, 2026-12-13): the /storage/ proxy must not be an open proxy.
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET, PUT } from '@/app/storage/[...key]/route';

const origin = 'http://minio.internal:9000';
const bucket = 'clinik-files';
const org = '11111111-1111-4111-8111-111111111111';
const file = '22222222-2222-4222-8222-222222222222';
const signed = '?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=abc';
const upstream = vi.fn<typeof fetch>();

function call(
  handler: typeof GET,
  key: string[],
  query = signed,
  init: { method?: string; headers?: Record<string, string>; body?: BodyInit } = {},
) {
  const request = new NextRequest(`http://web.local/storage/${key.join('/')}${query}`, {
    method: init.method ?? 'GET',
    headers: init.headers,
    body: init.body,
    ...(init.body ? { duplex: 'half' } : {}),
  } as ConstructorParameters<typeof NextRequest>[1]);
  return handler(request, { params: Promise.resolve({ key }) });
}

describe('M3b review: /storage/ proxy', () => {
  beforeEach(() => {
    vi.stubEnv('STORAGE_INTERNAL_ORIGIN', origin);
    vi.stubEnv('STORAGE_BUCKET', bucket);
    upstream.mockReset();
    upstream.mockResolvedValue(
      new Response('bytes', {
        status: 200,
        headers: {
          'content-type': 'text/html',
          'content-disposition': `attachment; filename="lab-report-${file}.pdf"`,
          'set-cookie': 'minio=1',
        },
      }),
    );
    vi.stubGlobal('fetch', upstream);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it.each([
    ['another bucket', ['other-bucket', org, file]],
    ['a non-UUID organization', [bucket, 'not-a-uuid', file]],
    ['a traversal segment', [bucket, '..', file]],
    ['an encoded traversal', [bucket, org, '..%2F..%2Fadmin']],
    ['an absolute URL segment', [bucket, 'http:', 'evil.example']],
    ['an extra segment', [bucket, org, file, 'extra']],
    ['a missing file segment', [bucket, org]],
    ['an uppercase UUID variant', [bucket, 'AAAAAAAA-1111-4111-8111-111111111111', file]],
  ])('refuses %s without contacting storage', async (_label, key) => {
    const response = await call(GET, key);
    expect(response.status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('refuses unsigned requests and an unconfigured origin without contacting storage', async () => {
    expect((await call(GET, [bucket, org, file], '')).status).toBe(403);
    vi.stubEnv('STORAGE_INTERNAL_ORIGIN', '');
    expect((await call(GET, [bucket, org, file])).status).toBe(503);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('forwards only to the configured origin and bucket path, never follows redirects', async () => {
    const hostile = `${signed}&x=//evil.example/&@evil.example`;
    await call(GET, [bucket, org, file], hostile);
    const [target, init] = upstream.mock.calls[0];
    const url = new URL(String(target));
    expect(url.origin).toBe(origin);
    expect(url.pathname).toBe(`/${bucket}/${org}/${file}`);
    expect(init?.redirect).toBe('manual');
    upstream.mockResolvedValueOnce(
      new Response(null, { status: 302, headers: { location: 'http://evil.example/' } }),
    );
    const redirected = await call(GET, [bucket, org, file]);
    expect(redirected.status).toBe(502);
    expect(redirected.headers.get('location')).toBeNull();
  });

  it('does not forward client headers on GET and strips upstream headers except disposition and length', async () => {
    const response = await call(GET, [bucket, org, file], signed, {
      headers: { cookie: 'session=secret', authorization: 'Bearer x', host: 'evil.example' },
    });
    const init = upstream.mock.calls[0][1];
    const sent = new Headers(init?.headers);
    expect(sent.get('cookie')).toBeNull();
    expect(sent.get('authorization')).toBeNull();
    expect(response.headers.get('content-type')).toBe('application/octet-stream');
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('content-disposition')).toBe(
      `attachment; filename="lab-report-${file}.pdf"`,
    );
  });

  it('caps PUT size, forces If-None-Match and returns no upstream body', async () => {
    const tooBig = await call(PUT, [bucket, org, file], signed, {
      method: 'PUT',
      headers: { 'content-length': String(20 * 1024 * 1024 + 1) },
      body: 'x',
    });
    expect(tooBig.status).toBe(413);
    expect(upstream).not.toHaveBeenCalled();
    const ok = await call(PUT, [bucket, org, file], signed, {
      method: 'PUT',
      headers: { 'content-length': '5', 'content-type': 'application/pdf', 'if-none-match': 'x' },
      body: '%PDF-',
    });
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe('');
    expect(new Headers(upstream.mock.calls[0][1]?.headers).get('if-none-match')).toBe('*');
  });
});
