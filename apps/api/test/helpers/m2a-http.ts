import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { StaffRole } from '@clinik/shared';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { CLOCK, type Clock } from '../../src/core/clock/clock';
import { PasswordService, SessionService, TokenService } from '../../src/modules/identity/core';
import { FILE_STORAGE, type FileStorage } from '../../src/modules/files/storage';
import {
  organizationA,
  organizationB,
  startDatabaseHarness,
  type DatabaseHarness,
} from '../db/harness';

export const primaryBranch = '20000000-0000-0000-0000-000000000001';
export const secondaryBranch = '20000000-0000-0000-0000-000000000002';
export const foreignBranch = '20000000-0000-0000-0000-000000000003';
export const password = 'M2a-Synthetic-Staff-57::';
export const api = '/api/v1';
export const orgPath = (orgId = organizationA) => `${api}/orgs/${orgId}`;
export interface Assignment {
  role: StaffRole;
  branchId: string | null;
}

export async function startM2aHttp(
  clock?: Clock,
  migrationsDirectory?: string,
  storage?: FileStorage,
) {
  const harness = await startDatabaseHarness(migrationsDirectory);
  let app: INestApplication | undefined;
  try {
    process.env.DATABASE_URL = harness.connectionString('clinic_app');
    const { AppModule } = await import('../../src/app.module');
    const { configureHttpApp } = await import('../../src/http-app');
    const builder = Test.createTestingModule({ imports: [AppModule] });
    if (clock) builder.overrideProvider(CLOCK).useValue(clock);
    if (storage) builder.overrideProvider(FILE_STORAGE).useValue(storage);
    const testing = await builder.compile();
    const application = testing.createNestApplication();
    app = application;
    const openapi = configureHttpApp(application);
    await application.init();
    const passwordHash = await application.get(PasswordService).hash(password);
    const meta = { ip: null, userAgent: null, requestId: 'm2a-fixture' };

    async function seed() {
      await harness.adminPool.query(
        'TRUNCATE users, organizations, audit_logs RESTART IDENTITY CASCADE',
      );
      await harness.adminPool.query(
        "INSERT INTO organizations (id, name, slug) VALUES ($1, 'Clinic A', 'm2a-a'), ($2, 'Clinic B', 'm2a-b')",
        [organizationA, organizationB],
      );
      await harness.adminPool.query(
        `INSERT INTO branches (id, organization_id, name, code, timezone)
         VALUES ($1, $4, 'Primary branch', 'BPA', 'UTC'), ($2, $4, 'Secondary branch', 'BSB', 'UTC'),
                ($3, $5, 'Foreign branch', 'BFC', 'UTC')`,
        [primaryBranch, secondaryBranch, foreignBranch, organizationA, organizationB],
      );
    }

    async function member(roles: Assignment[] = [], orgId = organizationA, platform = false) {
      const email = `m2a-staff-${randomUUID()}@example.test`;
      const fullName = 'Synthetic Profile Name';
      const {
        rows: [{ id }],
      } = await harness.adminPool.query<{ id: string }>(
        "INSERT INTO users (email, full_name, password_hash, status, is_platform_admin) VALUES ($1, $2, $3, 'active', $4) RETURNING id",
        [email, fullName, passwordHash, platform],
      );
      if (!platform || roles.length) {
        await harness.adminPool.query(
          'INSERT INTO organization_members (organization_id, user_id) VALUES ($1, $2)',
          [orgId, id],
        );
        for (const { role, branchId } of roles) {
          await harness.adminPool.query(
            'INSERT INTO staff_role_assignments (organization_id, user_id, role, branch_id) VALUES ($1, $2, $3, $4)',
            [orgId, id, role, branchId],
          );
        }
      }
      const token = await application.get(SessionService).create(id, meta);
      return { id, fullName, email, cookie: `__Host-session=${token.rawToken}` };
    }

    async function invitation(
      userId: string,
      role: StaffRole,
      branchId: string | null,
      orgId = organizationA,
    ) {
      const token = application.get(TokenService).generate();
      const email = `m2a-invite-${randomUUID()}@example.test`;
      const {
        rows: [{ id }],
      } = await harness.adminPool.query<{ id: string }>(
        `INSERT INTO invitations (organization_id, email, role, branch_id, token_hash, invited_by, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, now() + interval '1 day') RETURNING id`,
        [orgId, email, role, branchId, token.hash, userId],
      );
      return { id, email, path: `${api}/auth/invitations/${orgId}.${token.raw}` };
    }

    return {
      app: application,
      openapi,
      harness,
      seed,
      member,
      invitation,
      call(method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string, cookie?: string) {
        const call = request(application.getHttpServer())
          [method](path)
          .set('X-Requested-With', 'XMLHttpRequest');
        return cookie ? call.set('Cookie', cookie) : call;
      },
      async close() {
        try {
          await application.close();
        } finally {
          await harness.stop();
        }
      },
    };
  } catch (error) {
    try {
      await app?.close();
    } finally {
      await harness.stop();
    }
    throw error;
  }
}
export type M2aHttp = Awaited<ReturnType<typeof startM2aHttp>>;

export async function pendingPatient(
  { adminPool }: DatabaseHarness,
  orgId = organizationA,
  firstName = 'Fixture',
  lastName = 'Pending',
) {
  const id = randomUUID();
  await adminPool.query(
    `INSERT INTO patients (id, organization_id, mrn, first_name, last_name, date_of_birth, source_system)
     VALUES ($1, $2, 'MRN-' || lpad(nextval('mrn_seq')::text, 6, '0'), $3, $4, '1992-02-21', 'portal')`,
    [id, orgId, firstName, lastName],
  );
  return id;
}
