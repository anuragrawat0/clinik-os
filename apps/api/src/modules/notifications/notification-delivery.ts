import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { TenantTransaction } from '../../core/db/transaction-context';
import { auditLogs, branches } from '../../core/db/schema/m1a';
import { doctors } from '../../core/db/schema/m2a';
import { appointments, notifications } from '../../core/db/schema/m2c';
import { appointmentMail } from './appointment-mail';
import type { AuthMailTransport } from './auth-mailer';

type RunInTenant = <T>(
  orgId: string,
  operation: (tx: TenantTransaction) => Promise<T>,
) => Promise<T>;

export const notificationAttemptLimit = 3;

async function loadMessage(tx: TenantTransaction, orgId: string, id: string) {
  const [notice] = await tx
    .select({
      to: notifications.recipientEmail,
      template: notifications.template,
      relatedType: notifications.relatedType,
      relatedId: notifications.relatedId,
      appointmentIds: sql<unknown>`${notifications.payload}->'appointmentIds'`,
      status: notifications.status,
      attempts: notifications.attempts,
      lease: notifications.sentAt,
      fresh: sql<boolean>`${notifications.sentAt} > now() - interval '5 minutes'`,
    })
    .from(notifications)
    .where(and(eq(notifications.organizationId, orgId), eq(notifications.id, id)));
  if (!notice?.relatedId) return undefined;
  const series = notice.relatedType === 'appointment_series';
  if (!series && notice.relatedType !== 'appointment') return undefined;
  const cancellation = series && notice.template === 'appointment.cancellation';
  const ids = cancellation ? z.array(z.guid()).min(1).safeParse(notice.appointmentIds) : undefined;
  if (ids && !ids.success) return undefined;
  const occurrences = await tx
    .select({
      startsAt: appointments.startsAt,
      branchName: branches.name,
      doctorName: doctors.displayName,
      timezone: branches.timezone,
    })
    .from(appointments)
    .innerJoin(
      branches,
      and(eq(branches.organizationId, orgId), eq(branches.id, appointments.branchId)),
    )
    .innerJoin(
      doctors,
      and(eq(doctors.organizationId, orgId), eq(doctors.id, appointments.doctorId)),
    )
    .where(
      and(
        eq(appointments.organizationId, orgId),
        eq(series ? appointments.seriesId : appointments.id, notice.relatedId),
        ids && inArray(appointments.id, ids.data),
      ),
    )
    .orderBy(asc(appointments.startsAt));
  if (ids && occurrences.length !== ids.data.length) return undefined;
  const mail = appointmentMail(notice.template, series, occurrences);
  return mail && { notice, mail };
}

export class NotificationDelivery {
  constructor(
    private readonly runInTenant: RunInTenant,
    private readonly transport: AuthMailTransport,
    private readonly from: string,
  ) {}

  async failExpiredLease(orgId: string, id: string): Promise<void> {
    await this.runInTenant(orgId, async (tx) => {
      await tx
        .update(notifications)
        .set({
          status: 'failed',
          attempts: sql`${notifications.attempts} + 1`,
          lastError: 'NOTIFICATION_LEASE_EXPIRED',
          sentAt: null,
        })
        .where(
          and(
            eq(notifications.organizationId, orgId),
            eq(notifications.id, id),
            eq(notifications.status, 'sending'),
            eq(notifications.attempts, notificationAttemptLimit - 1),
            sql`(${notifications.sentAt} IS NULL OR ${notifications.sentAt} <= now() - interval '5 minutes')`,
          ),
        );
    });
  }

  async deliver(orgId: string, id: string, claim: Date): Promise<void> {
    const message = await this.runInTenant(orgId, async (tx) => {
      const loaded = await loadMessage(tx, orgId, id);
      if (!loaded) {
        await tx.insert(auditLogs).values({
          organizationId: orgId,
          actorType: 'system',
          action: 'job.tenant_mismatch',
          resourceType: 'notification',
          resourceId: id,
          outcome: 'error',
        });
        return undefined;
      }
      const { status, fresh, lease } = loaded.notice;
      return status === 'sending' && fresh && lease?.getTime() === claim.getTime()
        ? loaded
        : undefined;
    });
    if (!message) return;

    const { notice, mail } = message;
    let sent = false;
    try {
      await this.transport.sendMail({ from: this.from, to: notice.to, ...mail });
      sent = true;
    } catch {
      // SMTP exceptions may contain the recipient or message text.
    }

    const attempts = notice.attempts + 1;
    const retryInSeconds = 30 * 2 ** notice.attempts;
    await this.runInTenant(orgId, async (tx) => {
      await tx
        .update(notifications)
        .set(
          sent
            ? { status: 'sent', sentAt: sql`now()`, lastError: null }
            : {
                status: attempts >= notificationAttemptLimit ? 'failed' : 'pending',
                attempts,
                lastError: 'SMTP_DELIVERY_FAILED',
                sentAt:
                  attempts >= notificationAttemptLimit
                    ? null
                    : sql`now() + ${retryInSeconds} * interval '1 second'`,
              },
        )
        .where(
          and(
            eq(notifications.organizationId, orgId),
            eq(notifications.id, id),
            eq(notifications.status, 'sending'),
            eq(notifications.sentAt, claim),
          ),
        );
    });
  }
}
