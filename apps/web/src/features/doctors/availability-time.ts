function dateFormat(timeZone: string) {
  return new Intl.DateTimeFormat('en', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
}

function dateKey(format: Intl.DateTimeFormat, instant: Date): string {
  const parts = format.formatToParts(instant);
  const value = (type: string) => parts.find((part) => part.type === type)?.value;
  return `${value('year')!.padStart(4, '0')}-${value('month')}-${value('day')}`;
}

export function branchDate(instant: Date, timeZone: string): string {
  return dateKey(dateFormat(timeZone), instant);
}

export function localInstant(value: string, timeZone: string): Date | undefined {
  const nominal = Date.parse(`${value}Z`);
  if (!Number.isFinite(nominal)) return undefined;
  const hourMs = 3_600_000;
  const formatter = new Intl.DateTimeFormat('en', { timeZone, timeZoneName: 'longOffset' });
  // The surrounding instants supply the offsets on both sides of a transition.
  const candidates = [-24, 0, 24].flatMap((hours) => {
    const offset = formatter
      .formatToParts(nominal + hours * hourMs)
      .find(({ type }) => type === 'timeZoneName')?.value;
    if (offset === 'GMT') return [nominal];
    const match = /^GMT([+-])(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(offset ?? '');
    if (!match) return [];
    const seconds = Number(match[2]) * 3600 + Number(match[3]) * 60 + Number(match[4] ?? 0);
    return [nominal - (match[1] === '+' ? seconds : -seconds) * 1000];
  });
  const localClock = new Intl.DateTimeFormat('en', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const localDate = dateFormat(timeZone);
  const matching = candidates.filter((instant) => {
    const date = new Date(instant);
    return `${dateKey(localDate, date)}T${localClock.format(date)}` === value;
  });
  return matching.length ? new Date(Math.min(...matching)) : undefined;
}

export function weekEnd(now: Date, timeZone: string): Date {
  const endDate = new Date(`${branchDate(now, timeZone)}T00:00:00Z`);
  endDate.setUTCDate(endDate.getUTCDate() + 7);
  const date = endDate.toISOString().slice(0, 10);
  // Some zones change offsets at midnight. Use the first valid instant of that date.
  for (let minute = 0; minute < 24 * 60; minute++) {
    const local = localInstant(`${date}T${formatMinute(minute)}`, timeZone);
    if (local) return local;
  }
  return new Date(now.getTime() + 7 * 24 * 3_600_000);
}

export function formatMinute(minute: number): string {
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}

export function clockFormatter(timeZone: string) {
  const format = new Intl.DateTimeFormat('en-IN', {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
    hourCycle: 'h12',
  });
  return (instant: Date | number) => format.format(instant).toUpperCase();
}

const utcClock = clockFormatter('UTC');

export function clockTime(minute: number): string {
  return utcClock(minute * 60_000);
}

export function groupSlots<T extends { startsAt: string }>(slots: readonly T[], timeZone: string) {
  const groups = new Map<string, T[]>();
  const format = dateFormat(timeZone);
  for (const slot of slots) {
    const date = dateKey(format, new Date(slot.startsAt));
    const day = groups.get(date) ?? [];
    day.push(slot);
    groups.set(date, day);
  }
  return [...groups];
}

type Slot = { startsAt: string; endsAt: string; visitModes: readonly string[] };
type FreeRange = {
  start: number;
  end: number;
  slotMinutes: number;
  visitMode: string;
  slots: number[];
};

export function mergeFreeSlots(slots: readonly Slot[]): FreeRange[] {
  const ranges: FreeRange[] = [];
  for (const slot of slots) {
    const start = Date.parse(slot.startsAt);
    const end = Date.parse(slot.endsAt);
    const slotMinutes = (end - start) / 60_000;
    const visitMode = slot.visitModes.length === 1 ? slot.visitModes[0] : 'both';
    const last = ranges.at(-1);
    if (
      last &&
      last.end === start &&
      last.slotMinutes === slotMinutes &&
      last.visitMode === visitMode
    ) {
      last.end = end;
      last.slots.push(start);
    } else {
      ranges.push({ start, end, slotMinutes, visitMode, slots: [start] });
    }
  }
  return ranges;
}
