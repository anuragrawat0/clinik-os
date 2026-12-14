import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { isStorageBucket, isStorageOrigin } from '@clinik/shared';
import { createHash } from 'node:crypto';
import { addAbortSignal, type Readable } from 'node:stream';
import { z } from 'zod';
import { fileTypes, type files } from '../../core/db/schema/m3b';
import {
  StorageFailure,
  storageErrorName,
  storageHttpStatus,
} from '../../core/logging/startup-failure';

export const MAX_FILE_BYTES = 20 * 1024 * 1024;
export const FILE_STORAGE = Symbol('FILE_STORAGE');
export const STORAGE_INSPECT_TIMEOUT_MS = 15_000;
export const STORAGE_REMOVE_TIMEOUT_MS = 5_000;
type ContentType = (typeof fileTypes)[number];
type File = typeof files.$inferSelect;
type ObjectInfo = { sizeBytes: number; type: ContentType | null; sha256: Buffer };

export interface FileStorage {
  upload(file: File): Promise<string>;
  inspect(key: string, signal: AbortSignal): Promise<ObjectInfo | null>;
  remove(key: string, signal: AbortSignal): Promise<void>;
  download(file: File): Promise<string>;
}

const configSchema = z.object({
  STORAGE_INTERNAL_ORIGIN: z.string().refine(isStorageOrigin),
  STORAGE_BUCKET: z.string().refine(isStorageBucket),
  STORAGE_ACCESS_KEY: z.string().min(3),
  STORAGE_SECRET_KEY: z.string().min(8),
});

const signatures: Record<ContentType, Buffer> = {
  'application/pdf': Buffer.from('%PDF-'),
  'image/png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  'image/jpeg': Buffer.from([0xff, 0xd8, 0xff]),
};
const extensions: Record<ContentType, string> = {
  'application/pdf': 'pdf',
  'image/png': 'png',
  'image/jpeg': 'jpg',
};

export function magicType(bytes: Buffer): ContentType | null {
  return (
    fileTypes.find((type) => bytes.subarray(0, signatures[type].length).equals(signatures[type])) ??
    null
  );
}

function relativeUrl(url: string) {
  const signed = new URL(url);
  return `/storage${signed.pathname}${signed.search}`;
}

export class S3Storage implements FileStorage {
  private readonly bucket: string;
  private readonly client: S3Client;

  constructor(config: z.infer<typeof configSchema>) {
    this.bucket = config.STORAGE_BUCKET;
    this.client = new S3Client({
      endpoint: config.STORAGE_INTERNAL_ORIGIN,
      region: 'us-east-1',
      forcePathStyle: true,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      maxAttempts: 2,
      credentials: {
        accessKeyId: config.STORAGE_ACCESS_KEY,
        secretAccessKey: config.STORAGE_SECRET_KEY,
      },
    });
  }

  async initialize() {
    const head = new HeadBucketCommand({ Bucket: this.bucket });
    try {
      await this.client.send(head, { abortSignal: AbortSignal.timeout(5000) });
      return;
    } catch (error) {
      if (storageHttpStatus(error) !== 404) throw new StorageFailure('storage.headBucket', error);
    }
    try {
      await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }), {
        abortSignal: AbortSignal.timeout(5000),
      });
    } catch (error) {
      if (storageHttpStatus(error) !== 409) throw new StorageFailure('storage.createBucket', error);
    }
    try {
      await this.client.send(head, { abortSignal: AbortSignal.timeout(5000) });
    } catch (error) {
      throw new StorageFailure('storage.verifyBucket', error);
    }
  }

  onModuleDestroy() {
    this.client.destroy();
  }

  async upload(file: File) {
    return relativeUrl(
      await getSignedUrl(
        this.client,
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: file.storageKey,
          ContentType: file.contentType,
          ContentLength: file.sizeBytes,
          IfNoneMatch: '*',
          ChecksumSHA256: file.sha256?.toString('base64'),
        }),
        {
          expiresIn: 300,
          signableHeaders: new Set(['content-type', 'content-length', 'if-none-match']),
        },
      ),
    );
  }

  async inspect(
    key: string,
    abortSignal = AbortSignal.timeout(STORAGE_INSPECT_TIMEOUT_MS),
  ): Promise<ObjectInfo | null> {
    try {
      const object = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key }),
        { abortSignal },
      );
      if (!object.Body) return null;
      const hash = createHash('sha256');
      let sizeBytes = 0;
      let prefix = Buffer.alloc(0);
      const body = addAbortSignal(abortSignal, object.Body as Readable) as AsyncIterable<Buffer>;
      for await (const part of body) {
        sizeBytes += part.length;
        if (sizeBytes > MAX_FILE_BYTES) break;
        if (prefix.length < 8)
          prefix = Buffer.concat([prefix, part.subarray(0, 8 - prefix.length)]);
        hash.update(part);
      }
      return { sizeBytes, type: magicType(prefix), sha256: hash.digest() };
    } catch (error) {
      if (storageHttpStatus(error) === 404 && storageErrorName(error) !== 'NoSuchBucket')
        return null;
      throw error;
    }
  }

  async remove(key: string, abortSignal = AbortSignal.timeout(STORAGE_REMOVE_TIMEOUT_MS)) {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }), {
      abortSignal,
    });
  }

  async download(file: File) {
    return relativeUrl(
      await getSignedUrl(
        this.client,
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: file.storageKey,
          ResponseCacheControl: 'no-store',
          ResponseContentDisposition: `attachment; filename="lab-report-${file.id}.${extensions[file.contentType]}"`,
        }),
        { expiresIn: 60 },
      ),
    );
  }
}

function hasStorageEnvironment(env: NodeJS.ProcessEnv) {
  return Object.keys(configSchema.shape).some((field) => env[field] !== undefined);
}

export function requireStorageConfiguration(env: NodeJS.ProcessEnv = process.env): void {
  if (!hasStorageEnvironment(env)) throw new StorageFailure('storage.config');
}

export function configuredStorage(env: NodeJS.ProcessEnv = process.env) {
  if (!hasStorageEnvironment(env)) return null;
  const config = configSchema.safeParse(env);
  if (!config.success) throw new StorageFailure('storage.config', config.error);
  return new S3Storage(config.data);
}

export async function initializeStorage(env: NodeJS.ProcessEnv = process.env) {
  const storage = configuredStorage(env);
  try {
    await storage?.initialize();
  } catch (error) {
    storage?.onModuleDestroy();
    throw error;
  }
  return storage;
}
