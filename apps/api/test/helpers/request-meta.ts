import type { RequestMeta } from '../../src/modules/identity/core';

/** Request details that fixtures give a session. A fixture has no real request, so its ID can be null. */
export type FixtureMeta = Omit<RequestMeta, 'requestId'> & { requestId: string | null };
