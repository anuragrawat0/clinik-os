import { HeadBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';
import { logApiStartupFailure } from '../../src/core/logging/startup-failure';
import { initializeStorage } from '../../src/modules/files/storage';

const requireTestcontainers = createRequire(
  createRequire(import.meta.url).resolve('@testcontainers/postgresql'),
);
const { GenericContainer, Wait } = requireTestcontainers('testcontainers');
const image =
  'ghcr.io/coollabsio/minio:RELEASE.2025-10-15T17-29-55Z@sha256:69b55a1c1c5dc285ce04db96689f5b2102317fc77a50680a1874ca6efd1c87f9';
const accessKey = 'bootstrap-key';
const secretKey = 'bootstrap-secret';
const bucket = 'clinik-bootstrap-test';

describe('M3b MinIO startup', () => {
  it('bootstraps the absent bucket and accepts it on subsequent API startups', async () => {
    const minio = await new GenericContainer(image)
      .withCommand(['server', '/data'])
      .withEnvironment({ MINIO_ROOT_USER: accessKey, MINIO_ROOT_PASSWORD: secretKey })
      .withExposedPorts(9000)
      .withWaitStrategy(Wait.forHttp('/minio/health/ready', 9000))
      .start();
    const endpoint = `http://${minio.getHost()}:${minio.getMappedPort(9000)}`;
    const env = {
      STORAGE_INTERNAL_ORIGIN: endpoint,
      STORAGE_BUCKET: bucket,
      STORAGE_ACCESS_KEY: accessKey,
      STORAGE_SECRET_KEY: secretKey,
    };
    const client = new S3Client({
      endpoint,
      forcePathStyle: true,
      region: 'us-east-1',
      credentials: { accessKeyId: accessKey, secretAccessKey: secretKey },
    });
    const head = () => client.send(new HeadBucketCommand({ Bucket: bucket }));
    try {
      await expect(head()).rejects.toMatchObject({ $metadata: { httpStatusCode: 404 } });
      for (let startup = 0; startup < 2; startup++) {
        const storage = await initializeStorage(env);
        try {
          expect(storage).not.toBeNull();
          await expect(head()).resolves.toMatchObject({ $metadata: { httpStatusCode: 200 } });
        } finally {
          storage?.onModuleDestroy();
        }
      }
      const fatal = vi.fn();
      await initializeStorage({ ...env, STORAGE_ACCESS_KEY: 'bad-access-key' }).catch(
        (error: unknown) => logApiStartupFailure({ fatal }, 'nest.create', error),
      );
      expect(fatal).toHaveBeenCalledExactlyOnceWith(
        {
          step: 'storage.headBucket',
          errorClass: 'Error',
          code: 'InvalidAccessKeyId',
          systemCode: null,
          httpStatus: 403,
          s3ErrorName: 'InvalidAccessKeyId',
          configFields: [],
        },
        'API startup failed',
      );
    } finally {
      client.destroy();
      await minio.stop();
    }
  });
});
