import { DateTime } from 'luxon';
import { describe, expect, it } from 'vitest';
import { availabilityRangeMs, expandSlots } from '../../src/modules/scheduling/slot-engine';

type Input = Parameters<typeof expandSlots>[0];
const iso = (value: string) => new Date(value);
const interval = (start: string, end: string) => ({ startsAt: iso(start), endsAt: iso(end) });
const weekdayRule = (date: string, startMinute = 0, endMinute = 240) => ({
  isoWeekday: DateTime.fromISO(date, { zone: 'utc' }).weekday,
  startMinute,
  endMinute,
  slotMinutes: 30,
  visitMode: 'both' as const,
  effectiveFrom: date,
  effectiveTo: date,
});

function slotsFor(timezone: string, date: string, overrides: Partial<Input> = {}) {
  const day = DateTime.fromISO(date, { zone: timezone });
  return expandSlots({
    timezone,
    from: day.toJSDate(),
    to: day.plus({ days: 1 }).toJSDate(),
    now: iso('2026-01-01T00:00:00Z'),
    rules: [weekdayRule(date)],
    exceptions: [],
    busyIntervals: [],
    defaultSlotMinutes: 30,
    ...overrides,
  });
}

describe('slot expansion', () => {
  it('expands six half-hour slots from 09:00 to 12:00 in Kolkata', () => {
    const date = '2026-02-02';
    const items = slotsFor('Asia/Kolkata', date, { rules: [weekdayRule(date, 540, 720)] });
    expect(items).toHaveLength(6);
    expect(items[0]).toEqual({
      ...interval('2026-02-02T03:30Z', '2026-02-02T04:00Z'),
      visitModes: ['in_person', 'video'],
    });
    expect(items.at(-1)?.endsAt.toISOString()).toBe('2026-02-02T06:30:00.000Z');
  });

  it.each([
    [
      'Europe/London',
      '2026-03-29',
      [0, 60],
      [
        '2026-03-29T00:00',
        '2026-03-29T00:30',
        '2026-03-29T01:00',
        '2026-03-29T01:30',
        '2026-03-29T02:00',
        '2026-03-29T02:30',
      ],
    ],
    [
      'Europe/London',
      '2026-10-25',
      [60, 0],
      [
        '2026-10-24T23:00',
        '2026-10-24T23:30',
        '2026-10-25T00:00',
        '2026-10-25T00:30',
        '2026-10-25T02:00',
        '2026-10-25T02:30',
        '2026-10-25T03:00',
        '2026-10-25T03:30',
      ],
    ],
    [
      'America/New_York',
      '2026-03-08',
      [-300, -240],
      [
        '2026-03-08T05:00',
        '2026-03-08T05:30',
        '2026-03-08T06:00',
        '2026-03-08T06:30',
        '2026-03-08T07:00',
        '2026-03-08T07:30',
      ],
    ],
    [
      'America/New_York',
      '2026-11-01',
      [-240, -300],
      [
        '2026-11-01T04:00',
        '2026-11-01T04:30',
        '2026-11-01T05:00',
        '2026-11-01T05:30',
        '2026-11-01T07:00',
        '2026-11-01T07:30',
        '2026-11-01T08:00',
        '2026-11-01T08:30',
      ],
    ],
    [
      'Australia/Sydney',
      '2026-04-05',
      [660, 600],
      [
        '2026-04-04T13:00',
        '2026-04-04T13:30',
        '2026-04-04T14:00',
        '2026-04-04T14:30',
        '2026-04-04T15:00',
        '2026-04-04T15:30',
        '2026-04-04T17:00',
        '2026-04-04T17:30',
      ],
    ],
    [
      'Australia/Sydney',
      '2026-10-04',
      [600, 660],
      [
        '2026-10-03T14:00',
        '2026-10-03T14:30',
        '2026-10-03T15:00',
        '2026-10-03T15:30',
        '2026-10-03T16:00',
        '2026-10-03T16:30',
      ],
    ],
  ] as const)(
    'uses the real offset change in %s on %s, skipping gaps and using the first fold occurrence',
    (timezone, date, offsets, starts) => {
      const day = DateTime.fromISO(date, { zone: timezone });
      expect([day.offset, day.endOf('day').offset]).toEqual(offsets);
      expect(slotsFor(timezone, date)).toEqual(
        starts.map((start) => {
          const startsAt = iso(`${start}Z`);
          return {
            startsAt,
            endsAt: new Date(startsAt.getTime() + 30 * 60_000),
            visitModes: ['in_person', 'video'],
          };
        }),
      );
    },
  );

  it('skips unaligned starts inside the London spring-forward gap', () => {
    const date = '2026-03-29';
    const items = slotsFor('Europe/London', date, {
      rules: [{ ...weekdayRule(date, 15, 210), slotMinutes: 45 }],
    });
    expect(items).toEqual([
      {
        ...interval('2026-03-29T00:15Z', '2026-03-29T01:00Z'),
        visitModes: ['in_person', 'video'],
      },
      {
        ...interval('2026-03-29T01:30Z', '2026-03-29T02:15Z'),
        visitModes: ['in_person', 'video'],
      },
    ]);
  });

  it('keeps slots at or before the London spring-forward transition when the rule ends in the gap', () => {
    const date = '2026-03-29';
    const items = slotsFor('Europe/London', date, {
      rules: [{ ...weekdayRule(date, 15, 90), slotMinutes: 15 }],
    });
    expect(items).toEqual([
      {
        ...interval('2026-03-29T00:15Z', '2026-03-29T00:30Z'),
        visitModes: ['in_person', 'video'],
      },
      {
        ...interval('2026-03-29T00:30Z', '2026-03-29T00:45Z'),
        visitModes: ['in_person', 'video'],
      },
      {
        ...interval('2026-03-29T00:45Z', '2026-03-29T01:00Z'),
        visitModes: ['in_person', 'video'],
      },
    ]);
  });

  it('includes both effective dates and omits the preceding and following weeks', () => {
    const date = '2026-02-02';
    const items = slotsFor('UTC', date, {
      from: iso('2026-01-26T00:00Z'),
      to: iso('2026-02-17T00:00Z'),
      rules: [{ ...weekdayRule(date, 0, 30), effectiveTo: '2026-02-09' }],
    });
    expect(items.map(({ startsAt }) => startsAt.toISOString())).toEqual([
      '2026-02-02T00:00:00.000Z',
      '2026-02-09T00:00:00.000Z',
    ]);
  });

  it('drops starts at or before now, partial overlaps, and the wrong mode, while aligning and merging extras', () => {
    const day = '2026-02-02';
    const at = (time: string) => `${day}T${time}Z`;
    const range = (start: string, end: string) => interval(at(start), at(end));
    const items = slotsFor('UTC', day, {
      now: iso(at('00:00')),
      mode: 'video',
      rules: [
        { ...weekdayRule(day, 0, 150), visitMode: 'video' },
        { ...weekdayRule(day, 150, 180), visitMode: 'in_person' },
      ],
      exceptions: [
        { kind: 'unavailable', ...range('00:45', '01:00') },
        { kind: 'extra', ...range('01:30', '02:00') },
        { kind: 'extra', ...range('03:05', '04:14') },
      ],
      busyIntervals: [range('01:29', '01:30'), range('03:34', '03:35')],
    });
    expect(items).toEqual([
      { ...range('01:30', '02:00'), visitModes: ['in_person', 'video'] },
      { ...range('02:00', '02:30'), visitModes: ['video'] },
      { ...range('03:35', '04:05'), visitModes: ['in_person', 'video'] },
    ]);
  });

  it('rejects reversed or oversized windows and accepts exactly 31 days', () => {
    const from = iso('2026-02-02T00:00Z');
    const to = new Date(from.getTime() + availabilityRangeMs);
    expect(() => slotsFor('UTC', '2026-02-02', { from, to })).not.toThrow();
    expect(() => slotsFor('UTC', '2026-02-02', { from: to, to: from })).toThrow(RangeError);
    expect(() => slotsFor('UTC', '2026-02-02', { from, to: new Date(to.getTime() + 1) })).toThrow(
      RangeError,
    );
  });
});
