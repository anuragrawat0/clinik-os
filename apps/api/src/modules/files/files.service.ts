import { randomUUID } from 'node:crypto';
import { addAbortListener } from 'node:events';
import { HttpException, Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { forbidden, notFound } from '../../core/access/access';
import { AuditWriter } from '../../core/audit';
import { DATABASE, type DatabaseConnection } from '../../core/db/database.module';
import { encounters } from '../../core/db/schema/m3a';
import { files, fileTypes } from '../../core/db/schema/m3b';
import { runInTenant } from '../../core/jobs/run-in-tenant';
import { StorageFailure } from '../../core/logging/startup-failure';
import type { TenantOperation } from '../../core/tenancy-context/request-transaction';
import {
  FILE_STORAGE,
  STORAGE_INSPECT_TIMEOUT_MS,
  STORAGE_REMOVE_TIMEOUT_MS,
  type FileStorage,
} from './storage';

type File = typeof files.$inferSelect;
export type UploadInput = {
  originalName: string;
  contentType: (typeof fileTypes)[number];
  sizeBytes: number;
  sha256: string;
};

const unavailableFile = () => new HttpException({ code: 'FILE_NOT_AVAILABLE' }, 409);

async function withStorageTimeout<T>(ms: number, call: (signal: AbortSignal) => Promise<T>) {
  const signal = AbortSignal.timeout(ms);
  let listener: ReturnType<typeof addAbortListener> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    listener = addAbortListener(signal, () => reject(signal.reason));
  });
  try {
    return await Promise.race([deadline, call(signal)]);
  } finally {
    listener?.[Symbol.dispose]();
  }
}

@Injectable()
export class FilesService {
  constructor(
    @Inject(FILE_STORAGE) private readonly storage: FileStorage | null,
    @Inject(DATABASE) private readonly database: DatabaseConnection,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
  ) {}

  private async storageCall<T>(
    step: 'upload' | 'inspect' | 'remove' | 'download',
    call: (storage: FileStorage) => Promise<T>,
  ): Promise<T> {
    try {
      if (!this.storage) throw new StorageFailure('storage.config');
      return await call(this.storage);
    } catch (error) {
      const cause =
        error instanceof StorageFailure ? error : new StorageFailure(`storage.${step}`, error);
      throw new HttpException({ code: 'STORAGE_UNAVAILABLE' }, 503, { cause });
    }
  }

  async start(actor: TenantOperation, encounterId: string, input: UploadInput) {
    const { tx, orgId, userId } = actor;
    const [encounter] = await tx
      .select({ patientId: encounters.patientId })
      .from(encounters)
      .where(and(eq(encounters.organizationId, orgId), eq(encounters.id, encounterId)));
    if (!encounter) notFound();
    const id = randomUUID();
    const [file] = await tx
      .insert(files)
      .values({
        ...input,
        id,
        organizationId: orgId,
        patientId: encounter.patientId,
        uploadedBy: userId,
        purpose: 'lab_report',
        storageKey: `${orgId}/${id}`,
        sha256: Buffer.from(input.sha256, 'hex'),
      })
      .returning();
    const url = await this.storageCall('upload', (storage) => storage.upload(file));
    await this.record(actor, file, 'file.upload_started', file.status);
    return { id, url };
  }

  async confirm(actor: TenantOperation, id: string) {
    const scope = and(eq(files.organizationId, actor.orgId), eq(files.id, id));
    const [file] = await actor.tx.select().from(files).where(scope);
    if (!file) notFound();
    if (file.uploadedBy !== actor.userId) forbidden();
    if (file.status === 'deleted') throw unavailableFile();
    const response = { id, status: file.status as Exclude<File['status'], 'deleted'> };
    if (file.status !== 'pending_upload') return response;

    actor.afterCommit(async () => {
      const actual = await this.storageCall('inspect', (storage) =>
        withStorageTimeout(STORAGE_INSPECT_TIMEOUT_MS, (signal) =>
          storage.inspect(file.storageKey, signal),
        ),
      );
      if (!actual) throw new HttpException({ code: 'FILE_UPLOAD_MISSING' }, 409);
      const valid =
        actual.type === file.contentType &&
        actual.sizeBytes === file.sizeBytes &&
        file.sha256?.equals(actual.sha256);
      const status = valid ? 'available' : 'rejected';
      if (!valid)
        await this.storageCall('remove', (storage) =>
          withStorageTimeout(STORAGE_REMOVE_TIMEOUT_MS, (signal) =>
            storage.remove(file.storageKey, signal),
          ),
        );
      response.status = await runInTenant(this.database.db, actor.orgId, async (tx) => {
        const [updated] = await tx
          .update(files)
          .set({ status })
          .where(and(scope, eq(files.status, 'pending_upload'), eq(files.uploadedBy, actor.userId)))
          .returning();
        if (updated) {
          await this.record({ ...actor, tx }, updated, 'file.upload_confirmed', status);
          return status;
        }
        const [current] = await tx.select({ status: files.status }).from(files).where(scope);
        if (current?.status === 'available' || current?.status === 'rejected')
          return current.status;
        throw unavailableFile();
      });
    });
    return response;
  }

  async requireLabReport(actor: TenantOperation, patientId: string, id: string) {
    const [file] = await actor.tx
      .select({ status: files.status })
      .from(files)
      .where(
        and(
          eq(files.organizationId, actor.orgId),
          eq(files.patientId, patientId),
          eq(files.id, id),
          eq(files.purpose, 'lab_report'),
        ),
      );
    if (!file) notFound();
    if (file.status !== 'available') throw unavailableFile();
  }

  signReleasedReport(file: File) {
    return this.storageCall('download', (storage) => storage.download(file));
  }

  async download(actor: TenantOperation, id: string) {
    const [file] = await actor.tx
      .select()
      .from(files)
      .where(and(eq(files.organizationId, actor.orgId), eq(files.id, id)));
    if (!file) notFound();
    if (file.status !== 'available') throw unavailableFile();
    return {
      patientId: file.patientId,
      url: await this.storageCall('download', (storage) => storage.download(file)),
    };
  }

  private record(actor: TenantOperation, file: File, action: string, status: File['status']) {
    return this.audit.record(
      {
        action,
        outcome: 'success',
        organizationId: actor.orgId,
        actorUserId: actor.userId,
        patientId: file.patientId,
        resourceId: file.id,
        resourceType: 'file',
        metadata: { status },
      },
      actor.tx,
    );
  }
}
