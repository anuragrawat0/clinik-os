import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { lockPendingRegistration } from '../identity/pending-registration';
import { displayName, patientEmail, optionalPhoneInput } from '@clinik/shared';
import { HttpException, Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { AuditWriter } from '../../core/audit';
import { DATABASE, DatabaseConnection } from '../../core/db/database.module';
import {
  branches,
  organizationMembers,
  staffRoleAssignments,
  users,
} from '../../core/db/schema/m1a';
import { doctors } from '../../core/db/schema/m2a';
import { patientAccounts } from '../../core/db/schema/m4';
import { withTenantTransaction, type TenantTransaction } from '../../core/db/transaction-context';
import { parseInput } from '../../core/errors/http-validation';
import {
  AuthTokenService,
  IpRateLimiter,
  PasswordService,
  SessionService,
  type RequestMeta,
} from '../identity/core';
import { AuthMailer } from '../notifications/auth-mailer';
import { PatientService } from '../patients';
import { operation, selectClinic } from './portal-access';

const name = displayName.refine((value) => value.length <= 100);
const registration = z.strictObject({
  firstName: name,
  lastName: name,
  dateOfBirth: z.iso.date(),
  email: patientEmail,
  phone: optionalPhoneInput.optional(),
  password: z.string().max(512).optional(),
});

export function bookableDoctors(tx: TenantTransaction, orgId: string) {
  return tx
    .select({
      id: doctors.id,
      name: doctors.displayName,
      specialty: doctors.specialty,
      branchId: branches.id,
      timezone: branches.timezone,
      defaultSlotMinutes: doctors.defaultSlotMinutes,
    })
    .from(doctors)
    .innerJoin(
      organizationMembers,
      and(
        eq(organizationMembers.organizationId, orgId),
        eq(organizationMembers.userId, doctors.userId),
        eq(organizationMembers.status, 'active'),
      ),
    )
    .innerJoin(
      staffRoleAssignments,
      and(
        eq(staffRoleAssignments.organizationId, orgId),
        eq(staffRoleAssignments.userId, doctors.userId),
        eq(staffRoleAssignments.role, 'doctor'),
      ),
    )
    .innerJoin(
      branches,
      and(
        eq(branches.organizationId, orgId),
        eq(branches.id, staffRoleAssignments.branchId),
        eq(branches.status, 'active'),
      ),
    )
    .innerJoin(users, and(eq(users.id, doctors.userId), eq(users.status, 'active')))
    .where(and(eq(doctors.organizationId, orgId), eq(doctors.isActive, true)))
    .orderBy(doctors.displayName, doctors.id);
}

@Injectable()
export class RegistrationService {
  constructor(
    @Inject(DATABASE) private readonly database: DatabaseConnection,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(AuthTokenService) private readonly tokens: AuthTokenService,
    @Inject(PasswordService) private readonly passwords: PasswordService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(IpRateLimiter) private readonly limiter: IpRateLimiter,
    @Inject(AuthMailer) private readonly mail: AuthMailer,
    @Inject(PatientService) private readonly patients: PatientService,
  ) {}

  directory(slug: string) {
    return withTenantTransaction(this.database.db, { orgId: '' }, async (tx) => {
      const clinic = await selectClinic(tx, slug);
      const locations = await tx
        .select({ id: branches.id, name: branches.name, timezone: branches.timezone })
        .from(branches)
        .where(and(eq(branches.organizationId, clinic.id), eq(branches.status, 'active')))
        .orderBy(branches.name, branches.id);
      const roster = await bookableDoctors(tx, clinic.id);
      return {
        name: clinic.name,
        branches: locations.map((b) => ({
          ...b,
          doctors: roster
            .filter((d) => d.branchId === b.id)
            .map(({ id, name, specialty }) => ({ id, name, specialty })),
        })),
      };
    });
  }

  async register(slug: string, input: unknown, meta: RequestMeta, cookie?: string) {
    const started = performance.now();
    const { password, ...details } = parseInput(registration, input);
    const { email, firstName, lastName } = details;
    // Separate keys use M1's five-attempt, fifteen-minute window.
    for (const key of [
      'register-ip|' + (meta.ip ?? 'unknown'),
      'register-email|' + createHash('sha256').update(email).digest('hex'),
    ]) {
      const limit = this.limiter.consume('password-forgot', key);
      if (!limit.allowed) return { retryAfterSec: limit.retryAfterSec };
    }
    const fullName = (firstName + ' ' + lastName).slice(0, 200);
    if (password !== undefined) {
      const policy = this.passwords.checkPolicy(password, { email, fullName });
      if (policy !== 'ok') throw new HttpException({ code: policy }, 422);
    }
    const session = cookie ? await this.sessions.validate(cookie) : undefined;
    if (password === undefined && session?.status !== 'valid')
      throw new HttpException({ code: 'INVALID_REQUEST' }, 400);
    // Signed-in clinic enrollment does the same hash work but never sets credentials.
    const passwordHash = await this.passwords.hash(password ?? randomUUID());
    const token = await withTenantTransaction(this.database.db, { orgId: '' }, async (tx) => {
      const { id: orgId } = await selectClinic(tx, slug, true);
      // Apply clinic-local DOB validation equally to new and existing accounts.
      const demographics = await this.patients.validateRegistration({ tx, orgId }, details);
      const [created] =
        password === undefined
          ? []
          : await tx
              .insert(users)
              .values({ email, fullName, passwordHash, status: 'pending' })
              .onConflictDoNothing({ target: users.email })
              .returning({ id: users.id });
      const [existing] = await tx
        .select({ id: users.id, status: users.status, verified: users.emailVerifiedAt })
        .from(users)
        .where(eq(users.email, email));
      if (
        password === undefined &&
        (session?.status !== 'valid' ||
          session.context.userId !== existing?.id ||
          !existing.verified ||
          existing.status !== 'active')
      )
        throw new HttpException({ code: 'INVALID_REQUEST' }, 400);
      const userId = existing.id;
      if (
        !created &&
        password !== undefined &&
        existing.status === 'pending' &&
        !existing.verified
      ) {
        if (!(await lockPendingRegistration(tx, userId))) return null;
        await tx.update(users).set({ passwordHash, fullName }).where(eq(users.id, userId));
        return this.tokens.issue(userId, 'email_verify', undefined, tx);
      }
      // A public repeat must never bind a profile to an arbitrary account. A signed-in
      // verified user may add themselves to a different clinic without changing credentials.
      if (
        !created &&
        (session?.status !== 'valid' ||
          session.context.userId !== userId ||
          !existing.verified ||
          existing.status !== 'active')
      )
        return null;
      await tx.execute(sql`select set_config('app.current_user_id',${userId},true)`);
      const [linked] = await tx
        .select({ id: patientAccounts.id })
        .from(patientAccounts)
        .where(and(eq(patientAccounts.organizationId, orgId), eq(patientAccounts.userId, userId)));
      if (linked) return null;
      const patientId = await this.patients.createPending(
        operation(tx, orgId, userId, () => {
          throw new Error('Unexpected registration hook');
        }),
        demographics,
      );
      await tx.insert(patientAccounts).values({ organizationId: orgId, userId, patientId });
      await this.audit.record(
        {
          action: 'patient.registered',
          actorUserId: userId,
          actorRoles: ['patient'],
          resourceType: 'patient',
          patientId,
          organizationId: orgId,
          outcome: 'success',
          requestId: meta.requestId,
        },
        tx,
      );
      return created ? this.tokens.issue(userId, 'email_verify', undefined, tx) : null;
    });
    // Pad after releasing the connection. Use monotonic elapsed time, independent
    // of the injected business clock and the mail transport.
    await delay(Math.max(0, 250 - (performance.now() - started)));
    setImmediate(() => {
      void (token
        ? this.mail.send('email_verify', token, async () => email)
        : this.mail.registrationReminder(email));
    });
    return { accepted: true };
  }
}
