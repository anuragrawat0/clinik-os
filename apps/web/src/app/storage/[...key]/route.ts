import {
  knownS3Error,
  networkErrorClass,
  storageProxyConfig,
  systemErrorCode,
} from '@clinik/shared';
import type { NextRequest } from 'next/server';

export const dynamic = 'force-dynamic';

const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/;
const maxBytes = 20 * 1024 * 1024;
const noStore = { 'Cache-Control': 'no-store' };
type Context = { params: Promise<{ key: string[] }> };
type Method = 'PUT' | 'GET';

function storageResponse(status: number) {
  return new Response(null, { status, headers: noStore });
}

function reportRefusal(
  step: 'proxy.config' | 'proxy.validate' | 'proxy.fetch' | 'proxy.upstream',
  method: Method,
  httpStatus: number,
  error?: unknown,
  upstreamCode?: string | null,
) {
  const cause = error instanceof Error ? error.cause : undefined;
  const systemCode = systemErrorCode(error) ?? systemErrorCode(cause) ?? null;
  const s3ErrorName = knownS3Error(upstreamCode) ?? null;
  console.warn('Storage request refused', {
    step,
    method,
    errorClass: error === undefined ? null : networkErrorClass(error),
    code: systemCode ?? s3ErrorName,
    systemCode,
    httpStatus,
    s3ErrorName,
  });
}

async function proxy(request: NextRequest, { params }: Context, method: Method) {
  let config: ReturnType<typeof storageProxyConfig>;
  try {
    config = storageProxyConfig(process.env);
  } catch (error) {
    reportRefusal('proxy.config', method, 503, error);
    return storageResponse(503);
  }
  const [bucket, orgId, fileId, ...rest] = (await params).key;
  if (rest.length || bucket !== config.bucket || !uuid.test(orgId) || !uuid.test(fileId)) {
    reportRefusal('proxy.validate', method, 404);
    return storageResponse(404);
  }
  const target = new URL(`/${bucket}/${orgId}/${fileId}`, config.origin);
  target.search = new URL(request.url).search;
  if (!target.searchParams.has('X-Amz-Signature')) {
    reportRefusal('proxy.validate', method, 403);
    return storageResponse(403);
  }

  const headers = new Headers();
  let body: ReadableStream<Uint8Array> | undefined;
  if (method === 'PUT') {
    const size = request.headers.get('content-length') ?? '';
    if (!/^\d+$/.test(size) || Number(size) < 1 || Number(size) > maxBytes) {
      reportRefusal('proxy.validate', method, 413);
      return storageResponse(413);
    }
    headers.set('content-length', size);
    headers.set('content-type', request.headers.get('content-type') ?? 'application/octet-stream');
    headers.set('if-none-match', '*');
    body = request.body ?? undefined;
  }
  try {
    const init: RequestInit & { duplex: 'half' } = {
      method,
      headers,
      body,
      duplex: 'half',
      redirect: 'manual',
      cache: 'no-store',
      signal: request.signal,
    };
    const upstream = await fetch(target, init);
    if (!upstream.ok || method === 'PUT') {
      await upstream.body?.cancel();
      if (!upstream.ok)
        reportRefusal(
          'proxy.upstream',
          method,
          upstream.status,
          undefined,
          upstream.headers.get('x-minio-error-code'),
        );
      return storageResponse(
        method === 'PUT' && upstream.status === 404
          ? 503
          : upstream.status >= 300 && upstream.status < 400
            ? 502
            : upstream.status,
      );
    }
    const responseHeaders = new Headers(noStore);
    for (const name of ['content-disposition', 'content-length']) {
      const value = upstream.headers.get(name);
      if (value) responseHeaders.set(name, value);
    }
    responseHeaders.set('content-type', 'application/octet-stream');
    return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
  } catch (error) {
    if (!request.signal.aborted) reportRefusal('proxy.fetch', method, 502, error);
    return storageResponse(502);
  }
}

export function PUT(request: NextRequest, context: Context) {
  return proxy(request, context, 'PUT');
}
export function GET(request: NextRequest, context: Context) {
  return proxy(request, context, 'GET');
}
