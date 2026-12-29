import { createHmac } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { notFound } from '../../core/access/access';
import { AuditWriter } from '../../core/audit';
import { DATABASE, DatabaseConnection } from '../../core/db/database.module';
import { organizations } from '../../core/db/schema/m1a';
import { patients } from '../../core/db/schema/m2a';
import { appointments } from '../../core/db/schema/m2c';
import { patientAccounts } from '../../core/db/schema/m4';
import { withTenantTransaction, type TenantTransaction } from '../../core/db/transaction-context';
import type { TenantOperation } from '../../core/tenancy-context/request-transaction';
import type { SessionContext } from '../identity/core';
import { lockOrganization } from '../tenancy';

export type Profile = TenantOperation & {
  patientId: string;
  verified: boolean;
  slug: string;
  clinic: string;
  timezone: string;
  reference: string;
  patientName: string;
};
type Selector = { reference: string } | { slug: string } | { appointmentId: string };

export async function selectClinic(tx: TenantTransaction, slug: string, lock = false) {
  if (!/^[a-z0-9][a-z0-9-]{2,62}$/.test(slug)) notFound();
  const query = tx
    .select({ id: organizations.id, name: organizations.name })
    .from(organizations)
    .where(and(eq(organizations.slug, slug), eq(organizations.status, 'active')));
  const [clinic] = await (lock ? query.for('no key update') : query);
  if (!clinic) notFound();
  await tx.execute(sql`select set_config('app.current_org_id',${clinic.id},true)`);
  return clinic;
}

export function operation(
  tx: TenantTransaction,
  orgId: string,
  userId: string,
  afterCommit: TenantOperation['afterCommit'],
): TenantOperation {
  return {
    tx,
    orgId,
    userId,
    roles: [],
    afterCommit,
    afterRollback: () => {
      throw new Error('Unsupported portal rollback hook');
    },
  };
}

@Injectable()
export class PortalAccess {
  constructor(
    @Inject(DATABASE) private readonly database: DatabaseConnection,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
  ) {}

  private async each<T>(
    auth: SessionContext,
    selector: Selector | null,
    write: boolean,
    work: (profile: Profile) => Promise<T>,
  ) {
    const { userId, sessionId } = auth;
    const hooks: (() => Promise<void>)[] = [];
    const result = await withTenantTransaction(
      this.database.db,
      { orgId: '', userId },
      async (tx) => {
        const links = await tx
          .select({
            id: patientAccounts.id,
            orgId: patientAccounts.organizationId,
            slug: organizations.slug,
            clinic: organizations.name,
            timezone: organizations.defaultTimezone,
          })
          .from(patientAccounts)
          .innerJoin(organizations, eq(organizations.id, patientAccounts.organizationId))
          .where(and(eq(patientAccounts.userId, userId), eq(organizations.status, 'active')))
          .orderBy(organizations.name, organizations.id);
        const results: T[] = [];
        for (const link of links) {
          // This per-session selector includes neither a patient UUID nor a stable account identifier.
          const reference = createHmac('sha256', sessionId).update(link.id).digest('base64url');
          if (
            selector &&
            (('reference' in selector && selector.reference !== reference) ||
              ('slug' in selector && selector.slug !== link.slug))
          )
            continue;
          const { orgId, slug, clinic } = link;
          await tx.execute(sql`select set_config('app.current_org_id',${orgId},true)`);
          if (selector && 'appointmentId' in selector) {
            const [item] = await tx
              .select({ id: appointments.id })
              .from(appointments)
              .where(
                and(
                  eq(appointments.organizationId, orgId),
                  eq(appointments.id, selector.appointmentId),
                ),
              );
            if (!item) continue;
          }
          if (write && (await lockOrganization(tx, orgId)).status !== 'active') notFound();
          const [patient] = await tx
            .select({
              patientId: patients.id,
              verification: patients.verificationStatus,
              firstName: patients.firstName,
              lastName: patients.lastName,
            })
            .from(patientAccounts)
            .innerJoin(
              patients,
              and(eq(patients.organizationId, orgId), eq(patients.id, patientAccounts.patientId)),
            )
            .where(
              and(
                eq(patientAccounts.id, link.id),
                eq(patientAccounts.organizationId, orgId),
                eq(patientAccounts.userId, userId),
                eq(patients.status, 'active'),
              ),
            )
            .for('share');
          if (!patient) continue;
          const profile = {
            ...operation(tx, orgId, userId, (cb) => hooks.push(cb)),
            clinic,
            timezone: link.timezone,
            slug,
            reference,
            patientId: patient.patientId,
            patientName: `${patient.firstName} ${patient.lastName}`,
            verified: patient.verification === 'verified',
          };
          results.push(await work(profile));
          if (selector) break;
        }
        if (!results.length) notFound();
        return results;
      },
    );
    for (const hook of hooks) await hook();
    return result;
  }

  profiles(auth: SessionContext, requestId: string) {
    return this.each(auth, null, false, async (profile) => {
      await this.read(profile, 'profile', requestId);
      return {
        patientId: profile.reference,
        patientName: profile.patientName,
        clinic: profile.clinic,
        timezone: profile.timezone,
        slug: profile.slug,
        verified: profile.verified,
      };
    });
  }

  async one<T>(
    auth: SessionContext,
    selector: Selector,
    work: (profile: Profile) => Promise<T>,
    write = false,
  ) {
    return (await this.each(auth, selector, write, work))[0];
  }

  read(profile: Profile, resource: string, requestId: string, resourceId?: string) {
    return this.audit.record(
      {
        action: 'portal.record.read',
        outcome: 'success',
        actorUserId: profile.userId,
        actorRoles: ['patient'],
        patientId: profile.patientId,
        organizationId: profile.orgId,
        resourceType: resource,
        resourceId,
        requestId,
      },
      profile.tx,
    );
  }
}
