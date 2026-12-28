'use client';

import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import {
  branchDate,
  clockFormatter,
  groupSlots,
  mergeFreeSlots,
} from '@/features/doctors/availability-time';
import { KeptRows } from '@/features/m1/kept-rows';
import { useRowScope } from '@/features/m1/row-scope';
import { calendarToday, displayDay, type Mode, useBookableSlots } from './appointment-data';

export type SlotSelection = { date: string; mode: Mode; startsAt: string };

export function useSlotsForSelection(
  orgId: string,
  branchId: string,
  doctorId: string,
  timezone: string,
  selection: SlotSelection,
) {
  return useBookableSlots(orgId, branchId, doctorId, selection.date, timezone, selection.mode);
}

export function SlotPicker({
  selection,
  onChange,
  slots,
  timezone,
  doctorId,
}: {
  selection: SlotSelection;
  onChange: (selection: SlotSelection) => void;
  slots: ReturnType<typeof useSlotsForSelection>;
  timezone: string;
  doctorId: string;
}) {
  const clock = clockFormatter(timezone);
  const scope = useRowScope(doctorId);
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label="Date">
          {(props) => (
            <Input
              {...props}
              type="date"
              value={selection.date}
              min={calendarToday(timezone)}
              onChange={(event) =>
                onChange({ ...selection, date: event.target.value, startsAt: '' })
              }
              required
            />
          )}
        </FormField>
        <FormField label="Visit mode">
          {(props) => (
            <Select
              {...props}
              value={selection.mode}
              onChange={(event) =>
                onChange({ ...selection, mode: event.target.value as Mode, startsAt: '' })
              }
            >
              <option value="in_person">In person</option>
              <option value="video">Video</option>
            </Select>
          )}
        </FormField>
      </div>
      <KeptRows scope={scope} queries={[slots]} loading="Loading available times">
        {slots.data && (
          <div className="grid gap-2" aria-label="Available times">
            {slots.data.items.length === 0 && (
              <p className="text-muted-foreground">No available times on this date.</p>
            )}
            {groupSlots(slots.data.items, timezone)
              .filter(([day]) => day === selection.date)
              .map(([day, items]) => (
                <section key={day} aria-label={displayDay(day)} className="grid gap-2">
                  <strong>{displayDay(day)}</strong>
                  {mergeFreeSlots(items).map((range) => (
                    <div
                      key={`${range.start}/${range.end}`}
                      className="grid gap-2 rounded-lg bg-panel p-3.5"
                    >
                      <span className="text-muted-foreground">
                        {clock(range.start)} to {clock(range.end)} · {range.slotMinutes} min
                      </span>
                      <div className="flex flex-wrap gap-2">
                        {[...new Set(range.slots)].map((time) => {
                          const selected =
                            selection.startsAt && Date.parse(selection.startsAt) === time;
                          return (
                            <Button
                              key={time}
                              type="button"
                              tone={selected ? 'primary' : 'quiet'}
                              aria-pressed={!!selected}
                              onClick={() =>
                                onChange({ ...selection, startsAt: new Date(time).toISOString() })
                              }
                            >
                              {clock(time)}
                            </Button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </section>
              ))}
          </div>
        )}
      </KeptRows>
    </>
  );
}

export function initialSlotSelection(
  timezone: string,
  startsAt?: string,
  mode: Mode = 'in_person',
): SlotSelection {
  const today = calendarToday(timezone);
  const date = startsAt ? branchDate(new Date(startsAt), timezone) : today;
  return { date: date >= today ? date : today, mode, startsAt: '' };
}
