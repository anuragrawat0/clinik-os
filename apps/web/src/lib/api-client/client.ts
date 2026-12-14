import createClient from 'openapi-fetch';
import { getQueryClient } from '../query-client';
import { sessionEndedPath } from './problems';
import type { paths } from './schema';

export const apiClient = createClient<paths>({
  baseUrl: '/',
  credentials: 'same-origin',
  headers: { 'X-Requested-With': 'XMLHttpRequest' },
});

apiClient.use({
  onResponse({ schemaPath, response }) {
    if (
      response.status === 401 &&
      /^\/api\/v1\/(orgs|admin|portal)\//.test(schemaPath) &&
      typeof window !== 'undefined'
    ) {
      getQueryClient().clear();
      window.location.replace(sessionEndedPath);
    }
  },
});
