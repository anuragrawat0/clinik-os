import { and, gt, lt, notInArray } from 'drizzle-orm';
import { appointments } from '../../core/db/schema/m2c';

export const blockedAppointmentTimes = () =>
  notInArray(appointments.status, ['cancelled', 'no_show']);

export function appointmentTimesOverlap(startsAt: Date, endsAt: Date) {
  return and(lt(appointments.startsAt, endsAt), gt(appointments.endsAt, startsAt));
}
