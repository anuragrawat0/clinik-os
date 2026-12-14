import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET, PUT } from '@/app/storage/[...key]/route';

const bucket = 'clinic-test-files';
const organization = '11111111-1111-4111-8111-111111111111';
const file = '22222222-2222-4222-8222-222222222222';
const upstream = vi.fn<typeof fetch>();

function invoke(method: 'GET' | 'PUT', key: string[]) {
  const request = new NextRequest(
    `http://localhost/storage/${key.join('/')}?X-Amz-Signature=stub`,
    {
      method,
      ...(method === 'PUT' && { headers: { 'content-length': '5' }, body: '%PDF-' }),
    },
  );
  return (method === 'GET' ? GET : PUT)(request, { params: Promise.resolve({ key }) });
}

describe('M3b storage routing', () => {
  beforeEach(() => {
    vi.stubEnv('STORAGE_INTERNAL_ORIGIN', 'http://storage.invalid:9000');
    vi.stubEnv('STORAGE_BUCKET', bucket);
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

  it('refuses a different bucket before sending even a signed-shaped GET upstream', async () => {
    const response = await invoke('GET', ['other-bucket', organization, file]);
    expect(response.status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('refuses a PUT with an extra object-key segment without opening an upstream request', async () => {
    const response = await invoke('PUT', [bucket, organization, file, 'extra']);
    expect(response.status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('logs allowlisted diagnostics when storage refuses a link', async () => {
    upstream.mockResolvedValueOnce(
      new Response('Private upstream diagnostic', {
        status: 403,
        headers: { 'x-minio-error-code': 'Private upstream header' },
      }),
    );
    const response = await invoke('GET', [bucket, organization, file]);
    expect(response.status).toBe(403);
    expect(await response.text()).toBe('');
    expect(console.warn).toHaveBeenCalledExactlyOnceWith('Storage request refused', {
      step: 'proxy.upstream',
      method: 'GET',
      errorClass: null,
      code: null,
      systemCode: null,
      httpStatus: 403,
      s3ErrorName: null,
    });
  });

  it('returns storage unavailable when the upstream upload bucket is missing', async () => {
    upstream.mockResolvedValueOnce(
      new Response('<Code>NoSuchBucket</Code>', {
        status: 404,
        headers: { 'x-minio-error-code': 'NoSuchBucket' },
      }),
    );
    const response = await invoke('PUT', [bucket, organization, file]);
    expect(response.status).toBe(503);
    expect(await response.text()).toBe('');
    expect(console.warn).toHaveBeenCalledExactlyOnceWith('Storage request refused', {
      step: 'proxy.upstream',
      method: 'PUT',
      errorClass: null,
      code: 'NoSuchBucket',
      systemCode: null,
      httpStatus: 404,
      s3ErrorName: 'NoSuchBucket',
    });
  });
});
