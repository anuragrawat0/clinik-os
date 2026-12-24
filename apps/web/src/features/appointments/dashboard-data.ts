import { groupSlots } from '@/features/doctors/availability-time';
import { branchDay, type Appointment } from './appointment-data';

export type DayCount = { date: string; total: number; inPerson: number; video: number };
export type Load = 'quiet' | 'steady' | 'busy';

const upcomingStatuses: readonly string[] = ['scheduled', 'confirmed', 'checked_in'];

/** Cancelled and missed visits are never counted. */
export function countedVisits(items: readonly Appointment[]) {
  return items.filter(({ status }) => status !== 'cancelled' && status !== 'no_show');
}

/** Doctors get no visit type for a colleague's visit. An unknown type is never "in person". */
export function hasUnknownMode(items: readonly Appointment[]) {
  return countedVisits(items).some(({ visitMode }) => visitMode === null);
}

/** A visit belongs to the branch day on which it starts. */
export function visitsByDay(items: readonly Appointment[], timezone: string) {
  return new Map(groupSlots(countedVisits(items), timezone));
}

export function countDays(
  items: readonly Appointment[],
  timezone: string,
  first: string,
  days: number,
): DayCount[] {
  const visits = visitsByDay(items, timezone);
  return Array.from({ length: days }, (_, index) => {
    const date = branchDay(first, index);
    const daily = visits.get(date) ?? [];
    return {
      date,
      total: daily.length,
      inPerson: daily.filter(({ visitMode }) => visitMode === 'in_person').length,
      video: daily.filter(({ visitMode }) => visitMode === 'video').length,
    };
  });
}

export function nextVisits(items: readonly Appointment[], now: Date, limit = 4) {
  return items
    .filter(
      ({ startsAt, status }) =>
        Date.parse(startsAt) >= now.getTime() && upcomingStatuses.includes(status),
    )
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))
    .slice(0, limit);
}

/** Monday is 0. */
export function weekdayIndex(date: string) {
  return (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
}

export function monthOf(date: string) {
  const first = `${date.slice(0, 7)}-01`;
  const next = new Date(`${first}T00:00:00Z`);
  next.setUTCMonth(next.getUTCMonth() + 1);
  return {
    first,
    days: Math.round((next.getTime() - Date.parse(`${first}T00:00:00Z`)) / 86_400_000),
  };
}

/** Thirds of the busiest day. The floor of three keeps one or two visits from reading as busy. */
export function dayLoad(total: number, busiest: number): Load | null {
  if (!total) return null;
  const share = total / Math.max(busiest, 3);
  return share <= 1 / 3 ? 'quiet' : share <= 2 / 3 ? 'steady' : 'busy';
}
