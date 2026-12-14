import { HttpException } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import { appointments } from '../../core/db/schema/m2c';
import { videoSessions } from '../../core/db/schema/m4';
import type { TenantOperation } from '../../core/tenancy-context/request-transaction';

export const activeVideoStatuses = ['scheduled', 'confirmed', 'checked_in', 'in_progress'] as const;

export function activeVideoAppointment() {
  return inArray(appointments.status, activeVideoStatuses);
}

export function videoWindow({ startsAt, endsAt }: { startsAt: Date; endsAt: Date }) {
  return {
    opensAt: new Date(startsAt.getTime() - 10 * 60_000),
    closesAt: new Date(endsAt.getTime() + 30 * 60_000),
  };
}

export function requireVideoWindow(window: ReturnType<typeof videoWindow>, now: Date) {
  if (now < window.opensAt || now >= window.closesAt)
    throw new HttpException({ code: 'VIDEO_WINDOW_CLOSED' }, 409);
}

export async function startVideoSession(
  { tx, orgId }: Pick<TenantOperation, 'tx' | 'orgId'>,
  appointmentId: string,
  now: Date,
) {
  const scope = and(
    eq(videoSessions.organizationId, orgId),
    eq(videoSessions.appointmentId, appointmentId),
  );
  const [session] = await tx.select().from(videoSessions).where(scope).for('no key update');
  if (!session || session.status === 'ended')
    throw new HttpException({ code: 'VIDEO_SESSION_UNAVAILABLE' }, 409);
  requireVideoWindow(session, now);
  await tx.update(videoSessions).set({ status: 'live', startedAt: now }).where(scope);
}
