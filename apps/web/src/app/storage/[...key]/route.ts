import type { NextRequest } from 'next/server';

export const dynamic = 'force-dynamic';

const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/;
const maxBytes = 20 * 1024 * 1024;
const noStore = { 'Cache-Control': 'no-store' };
type Context = { params: Promise<{ key: string[] }> };
type Method = 'PUT' | 'GET';

function storageResponse(method: Method, status: number) {
  if (status >= 400) console.warn('Storage request refused', { method, status });
  return new Response(null, { status, headers: noStore });
}

async function proxy(request: NextRequest, { params }: Context, method: Method) {
  const [bucket, orgId, fileId, ...rest] = (await params).key;
  if (
    rest.length ||
    bucket !== (process.env.STORAGE_BUCKET ?? 'clinik-files') ||
    !uuid.test(orgId) ||
    !uuid.test(fileId)
  ) {
    return storageResponse(method, 404);
  }
  const origin = process.env.STORAGE_INTERNAL_ORIGIN;
  if (!origin) return storageResponse(method, 503);
  const target = new URL(`/${bucket}/${orgId}/${fileId}`, origin);
  target.search = new URL(request.url).search;
  if (!target.searchParams.has('X-Amz-Signature')) return storageResponse(method, 403);

  const headers = new Headers();
  let body: ReadableStream<Uint8Array> | undefined;
  if (method === 'PUT') {
    const size = request.headers.get('content-length') ?? '';
    if (!/^\d+$/.test(size) || Number(size) < 1 || Number(size) > maxBytes) {
      return storageResponse(method, 413);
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
    };
    const upstream = await fetch(target, init);
    if (!upstream.ok || method === 'PUT') {
      await upstream.body?.cancel();
      return storageResponse(
        method,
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
  } catch {
    return storageResponse(method, 502);
  }
}

export function PUT(request: NextRequest, context: Context) {
  return proxy(request, context, 'PUT');
}
export function GET(request: NextRequest, context: Context) {
  return proxy(request, context, 'GET');
}
