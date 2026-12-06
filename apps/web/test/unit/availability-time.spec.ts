import { expect, it } from 'vitest';
import {
  branchDate,
  groupSlots,
  localInstant,
  mergeFreeSlots,
  weekEnd,
} from '@/features/doctors/availability-time';

it('selects the earlier London offset in a fold and rejects a nonexistent time', () => {
  expect(localInstant('2026-10-25T01:15', 'Europe/London')?.toISOString()).toBe(
    '2026-10-25T00:15:00.000Z',
  );
  expect(localInstant('2026-03-29T01:15', 'Europe/London')).toBeUndefined();
});

it('splits contiguous preview times of the same length when the visit mode changes', () => {
  const ranges = mergeFreeSlots([
    { startsAt: '2026-12-04T09:00:00Z', endsAt: '2026-12-04T09:15:00Z', visitModes: ['in_person'] },
    { startsAt: '2026-12-04T09:15:00Z', endsAt: '2026-12-04T09:30:00Z', visitModes: ['video'] },
  ]);
  expect(ranges.map(({ slotMinutes, visitMode }) => [slotMinutes, visitMode])).toEqual([
    [15, 'in_person'],
    [15, 'video'],
  ]);
});

it('splits contiguous preview times of the same mode when the length changes', () => {
  const ranges = mergeFreeSlots([
    { startsAt: '2026-12-04T09:00:00Z', endsAt: '2026-12-04T09:15:00Z', visitModes: ['video'] },
    { startsAt: '2026-12-04T09:15:00Z', endsAt: '2026-12-04T09:45:00Z', visitModes: ['video'] },
  ]);
  expect(ranges.map(({ slotMinutes, visitMode }) => [slotMinutes, visitMode])).toEqual([
    [15, 'video'],
    [30, 'video'],
  ]);
});

it('groups by branch-local day and ends the seven-day preview at local midnight', () => {
  const start = new Date('2026-10-24T23:30:00.000Z');
  const first = { startsAt: '2026-10-24T23:45:00.000Z' };
  const second = { startsAt: '2026-10-25T23:45:00.000Z' };
  const third = { startsAt: '2026-10-26T00:00:00.000Z' };
  expect(branchDate(start, 'Europe/London')).toBe('2026-10-25');
  expect(groupSlots([first, second, third], 'Europe/London')).toEqual([
    ['2026-10-25', [first, second]],
    ['2026-10-26', [third]],
  ]);
  expect(weekEnd(start, 'Europe/London').toISOString()).toBe('2026-11-01T00:00:00.000Z');
});
