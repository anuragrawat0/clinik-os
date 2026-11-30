import { DateTime } from 'luxon';
import type { availabilityExceptions, availabilityRules } from '../../core/db/schema/m2b';

const minuteMs = 60_000;
export const availabilityRangeMs = 31 * 24 * 60 * minuteMs;
export const bookableModes = ['in_person', 'video'] as const;
export type BookableMode = (typeof bookableModes)[number];

export interface Interval {
  startsAt: Date;
  endsAt: Date;
}

type Rule = Pick<
  typeof availabilityRules.$inferSelect,
  | 'isoWeekday'
  | 'startMinute'
  | 'endMinute'
  | 'slotMinutes'
  | 'visitMode'
  | 'effectiveFrom'
  | 'effectiveTo'
>;
type Exception = Pick<typeof availabilityExceptions.$inferSelect, 'startsAt' | 'endsAt' | 'kind'>;

interface SlotInput {
  timezone: string;
  from: Date;
  to: Date;
  now: Date;
  rules: readonly Rule[];
  exceptions: readonly Exception[];
  busyIntervals: readonly Interval[];
  defaultSlotMinutes: number;
  mode?: BookableMode;
}

function localMinute(day: DateTime, minute: number, timezone: string, skipGap: boolean) {
  const wall = day.plus({ minutes: minute });
  const zoned = wall.setZone(timezone, { keepLocalTime: true });
  // Luxon advances a nonexistent wall time by the length of the gap.
  if (skipGap && zoned.setZone('utc', { keepLocalTime: true }).toMillis() !== wall.toMillis())
    return undefined;
  // During a fold the earliest instant is the first occurrence of that wall time.
  return Math.min(...zoned.getPossibleOffsets().map((candidate) => candidate.toMillis()));
}

export function expandSlots(input: SlotInput) {
  const { timezone, rules, exceptions, busyIntervals, defaultSlotMinutes, mode } = input;
  const from = input.from.getTime();
  const to = input.to.getTime();
  const now = input.now.getTime();
  if (!(from < to && to - from <= availabilityRangeMs)) throw new RangeError('Invalid slot range');

  const blocked = [...busyIntervals, ...exceptions.filter(({ kind }) => kind === 'unavailable')];
  const slots = new Map<string, { start: number; end: number; modes: Set<BookableMode> }>();
  function add(start: number, end: number, visitMode: Rule['visitMode']) {
    if (start < from || end > to || start <= now) return;
    if (mode && visitMode !== 'both' && mode !== visitMode) return;
    if (
      blocked.some(({ startsAt, endsAt }) => start < endsAt.getTime() && end > startsAt.getTime())
    )
      return;
    const key = `${start}/${end}`;
    const slot = slots.get(key) ?? { start, end, modes: new Set<BookableMode>() };
    for (const value of visitMode === 'both' ? bookableModes : [visitMode]) slot.modes.add(value);
    slots.set(key, slot);
  }

  // Use UTC for calendar arithmetic, so adding minutes cannot change the nominal wall time.
  const firstDay = DateTime.fromJSDate(input.from, { zone: timezone })
    .setZone('utc', { keepLocalTime: true })
    .startOf('day');
  const lastDay = DateTime.fromJSDate(input.to, { zone: timezone })
    .setZone('utc', { keepLocalTime: true })
    .startOf('day');
  for (let day = firstDay; day <= lastDay; day = day.plus({ days: 1 })) {
    const date = day.toISODate()!;
    for (const rule of rules) {
      if (rule.isoWeekday !== day.weekday || rule.effectiveFrom > date) continue;
      if (rule.effectiveTo !== null && rule.effectiveTo < date) continue;
      const ruleEnd = localMinute(day, rule.endMinute, timezone, false)!;
      for (
        let minute = rule.startMinute;
        minute + rule.slotMinutes <= rule.endMinute;
        minute += rule.slotMinutes
      ) {
        const start = localMinute(day, minute, timezone, true);
        if (start === undefined) continue;
        const end = start + rule.slotMinutes * minuteMs;
        if (end <= ruleEnd) add(start, end, rule.visitMode);
      }
    }
  }

  const duration = defaultSlotMinutes * minuteMs;
  for (const exception of exceptions) {
    if (exception.kind !== 'extra') continue;
    const aligned = exception.startsAt.getTime();
    const first = aligned + Math.max(0, Math.ceil((from - aligned) / duration)) * duration;
    const end = exception.endsAt.getTime();
    for (let start = first; start < to && start + duration <= end; start += duration) {
      add(start, start + duration, 'both');
    }
  }

  return [...slots.values()]
    .sort((a, b) => a.start - b.start || a.end - b.end)
    .map(({ start, end, modes }) => ({
      startsAt: new Date(start),
      endsAt: new Date(end),
      visitModes: bookableModes.filter((value) => modes.has(value)),
    }));
}
