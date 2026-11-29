import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
});

it('redirects to the session-ended page on a tenant 401', async () => {
  const replace = vi.fn();
  vi.stubGlobal('window', { location: { replace } });
  // The client captures the Request constructor at module load and resolves the
  // browser-relative base URL. Node needs both replaced for this unit environment.
  class FakeRequest {
    url: string;
    method: string | undefined;
    constructor(url: string, init?: { method?: string }) {
      this.url = String(url);
      this.method = init?.method;
    }
  }
  vi.stubGlobal('Request', FakeRequest);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(null, { status: 401 })),
  );

  const { getQueryClient } = await import('../../src/lib/query-client');
  const cache = getQueryClient();
  cache.setQueryData(['test-patient'], { id: 'synthetic-patient' });
  const clear = vi.spyOn(cache, 'clear');
  const { apiClient } = await import('../../src/lib/api-client/client');
  await apiClient.GET('/api/v1/orgs/{orgId}/patients/{patientId}', {
    params: {
      path: {
        orgId: '00000000-0000-4000-8000-000000000000',
        patientId: '00000000-0000-4000-8000-000000000001',
      },
    },
  });

  expect(replace).toHaveBeenCalledWith('/login?reason=session-ended');
  expect(clear).toHaveBeenCalledTimes(1);
  expect(clear.mock.invocationCallOrder[0]).toBeLessThan(replace.mock.invocationCallOrder[0]);
  expect(cache.getQueryData(['test-patient'])).toBeUndefined();
});
