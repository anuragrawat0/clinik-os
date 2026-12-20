import type { ArgumentsHost } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AuditWriter } from '../../src/core/audit';
import type { DatabaseConnection } from '../../src/core/db/database.module';
import { ProblemDetailsFilter } from '../../src/core/errors/problem-details.filter';
import { logger } from '../../src/core/logging/logger';
import { logApiStartupFailure, StorageFailure } from '../../src/core/logging/startup-failure';
import type { TenantOperation } from '../../src/core/tenancy-context/request-transaction';
import { FilesService } from '../../src/modules/files/files.service';
import { configuredStorage, requireStorageConfiguration } from '../../src/modules/files/storage';

const secret = 'synthetic-credential-and-private-report.pdf';
const url = `http://storage.invalid/fixture/${secret}`;
const actor = {
  tx: {
    select: () => ({ from: () => ({ where: async () => [{ status: 'available' }] }) }),
  },
} as unknown as TenantOperation;

function responseHost() {
  const response = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn(),
    type: vi.fn().mockReturnThis(),
    setHeader: vi.fn(),
  };
  const host = {
    switchToHttp: () => ({
      getRequest: () => ({ originalUrl: `/api/v1/orgs/test/files/${secret}/download` }),
      getResponse: () => response,
    }),
  } as unknown as ArgumentsHost;
  return { host, response };
}

describe('M3b storage failure logging', () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([
    {
      sdkFields: {
        name: 'NoSuchBucket',
        $metadata: { httpStatusCode: 404, requestId: secret },
        Bucket: secret,
      },
      expected: {
        code: 'NoSuchBucket',
        systemCode: null,
        httpStatus: 404,
        s3ErrorName: 'NoSuchBucket',
      },
    },
    {
      sdkFields: { code: 'ECONNREFUSED', name: secret, hostname: url },
      expected: {
        code: 'ECONNREFUSED',
        systemCode: 'ECONNREFUSED',
        httpStatus: null,
        s3ErrorName: null,
      },
    },
    {
      sdkFields: {
        code: 'SYNTHETIC_SECRET',
        name: 'SyntheticSecret',
        $metadata: { httpStatusCode: secret },
      },
      expected: { code: null, systemCode: null, httpStatus: null, s3ErrorName: null },
    },
  ])(
    'logs only allowlisted fields for an API storage failure ($expected.code)',
    async ({ sdkFields, expected }) => {
      const failure = Object.assign(new Error(`Request to ${url} failed`), sdkFields);
      const files = new FilesService(
        {
          download: vi.fn().mockRejectedValue(failure),
          upload: vi.fn(),
          inspect: vi.fn(),
          remove: vi.fn(),
        },
        {} as DatabaseConnection,
        {} as AuditWriter,
      );
      const log = vi.spyOn(logger, 'error').mockImplementation(() => {});
      const { host, response } = responseHost();

      await files
        .download(actor, 'fixture')
        .catch((error: unknown) => new ProblemDetailsFilter().catch(error, host));

      expect(response.status).toHaveBeenCalledExactlyOnceWith(503);
      expect(response.json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'STORAGE_UNAVAILABLE' }),
      );
      expect(log).toHaveBeenCalledExactlyOnceWith(
        { step: 'storage.download', errorClass: 'Error', ...expected },
        'File storage request failed',
      );
      expect(JSON.stringify([log.mock.calls, response.json.mock.calls])).not.toContain(secret);
    },
  );

  it('reports missing and partial runtime configuration without values', () => {
    const fatal = vi.fn();
    for (const check of [
      () => requireStorageConfiguration({}),
      () => configuredStorage({ STORAGE_ACCESS_KEY: secret }),
    ]) {
      try {
        check();
        expect.unreachable('Storage configuration should fail');
      } catch (error) {
        expect(error).toBeInstanceOf(StorageFailure);
        logApiStartupFailure({ fatal }, 'nest.create', error);
      }
    }
    expect(fatal.mock.calls).toEqual([
      [
        {
          step: 'storage.config',
          errorClass: 'UnknownError',
          code: 'STORAGE_NOT_CONFIGURED',
          systemCode: null,
          httpStatus: null,
          s3ErrorName: null,
          configFields: [
            'STORAGE_INTERNAL_ORIGIN',
            'STORAGE_BUCKET',
            'STORAGE_ACCESS_KEY',
            'STORAGE_SECRET_KEY',
          ],
        },
        'API startup failed',
      ],
      [
        {
          step: 'storage.config',
          errorClass: 'ZodError',
          code: 'STORAGE_CONFIG_INVALID',
          systemCode: null,
          httpStatus: null,
          s3ErrorName: null,
          configFields: ['STORAGE_INTERNAL_ORIGIN', 'STORAGE_BUCKET', 'STORAGE_SECRET_KEY'],
        },
        'API startup failed',
      ],
    ]);
    expect(JSON.stringify(fatal.mock.calls)).not.toContain(secret);
  });
});
