'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useHydrated } from '@/components/auth/use-hydrated';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { KeptRows } from '@/features/m1/kept-rows';
import { useRowScope } from '@/features/m1/row-scope';
import { LoadError, Notice } from '@/features/m1/ui';
import { apiClient } from '@/lib/api-client/client';
import { checkResponse, problemMessage, responseData } from '@/lib/api-client/problems';
import type { components } from '@/lib/api-client/schema';
import { useSingleFlightSubmit } from '@/lib/use-single-flight-submit';
import { QuarterHourSelect, SlotLengthSelect } from './availability-controls';
import { clockTime } from './availability-time';

const rulesPath = '/api/v1/orgs/{orgId}/doctors/{doctorId}/availability-rules';
export const availabilityKey = ({ orgId, doctorId }: DoctorPath) =>
  ['availability', orgId, doctorId] as const;
export type DoctorPath = { orgId: string; doctorId: string };
type Rule = components['schemas']['AvailabilityRuleDto'];
type ReplaceRules = components['schemas']['ReplaceRulesDto'];
const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const modes = { in_person: 'In person', video: 'Video', both: 'In person and video' } as const;
type Mode = keyof typeof modes;

type RuleInput = ReplaceRules['rules'][number];

function RuleForm({
  path,
  branchId,
  on,
  initial,
  defaultSlotMinutes,
}: {
  path: DoctorPath;
  branchId: string;
  on: string;
  initial: Rule[];
  defaultSlotMinutes: number;
}) {
  const [blocks, setBlocks] = useState(initial);
  const [invalid, setInvalid] = useState(false);
  const next = useRef(0);
  const cache = useQueryClient();
  const hydrated = useHydrated();
  const runSubmit = useSingleFlightSubmit();
  const save = useMutation({
    mutationFn: async (body: ReplaceRules) => {
      const { response, error } = await apiClient.PUT(rulesPath, { params: { path }, body });
      checkResponse(response, error);
    },
    onSuccess: () => cache.invalidateQueries({ queryKey: availabilityKey(path) }),
  });
  function add(isoWeekday: number) {
    const id = `new-${next.current++}`;
    setBlocks((previous) => [
      ...previous,
      {
        id,
        isoWeekday,
        branchId,
        effectiveFrom: on,
        effectiveTo: null,
        startMinute: 540,
        endMinute: 720,
        slotMinutes: defaultSlotMinutes,
        visitMode: 'both',
      },
    ]);
  }

  function update(id: string, fields: Partial<RuleInput>) {
    setBlocks((previous) =>
      previous.map((rule) => (rule.id === id ? { ...rule, ...fields } : rule)),
    );
  }

  return (
    <form
      className="grid gap-4"
      aria-label="Edit weekly hours"
      aria-busy={save.isPending}
      method="post"
      onSubmit={(event) => {
        event.preventDefault();
        if (!hydrated || save.isPending) return;
        const rules = blocks.map(
          ({ isoWeekday, startMinute, endMinute, slotMinutes, visitMode }) => ({
            isoWeekday,
            startMinute,
            endMinute,
            slotMinutes,
            visitMode,
          }),
        );
        const isInvalid = rules.some(({ startMinute, endMinute }) => startMinute >= endMinute);
        setInvalid(isInvalid);
        if (!isInvalid)
          void runSubmit(() => save.mutateAsync({ branchId, effectiveFrom: on, rules }));
      }}
    >
      {weekdays.map((day, index) => (
        <fieldset
          key={day}
          className="grid min-w-0 gap-2 rounded-lg border border-border px-3.5 pt-1.5 pb-3.5"
          disabled={save.isPending}
        >
          <legend className="px-1 text-sm font-semibold">{day}</legend>
          {blocks
            .filter(({ isoWeekday }) => isoWeekday === index + 1)
            .map((rule) => {
              const remainder = (rule.endMinute - rule.startMinute) % rule.slotMinutes;
              return (
                <div
                  key={rule.id}
                  className="grid grid-cols-2 gap-x-2 gap-y-3 max-sm:[&>:nth-child(n+3)]:col-span-2 xl:grid-cols-[1fr_1fr_1fr_1.25fr_auto] xl:items-end"
                >
                  <FormField label="Start time">
                    {(props) => (
                      <QuarterHourSelect
                        {...props}
                        minutes={rule.startMinute}
                        onChange={(event) =>
                          update(rule.id, { startMinute: Number(event.target.value) })
                        }
                      />
                    )}
                  </FormField>
                  <FormField label="End time">
                    {(props) => (
                      <QuarterHourSelect
                        {...props}
                        end
                        minutes={rule.endMinute}
                        onChange={(event) =>
                          update(rule.id, { endMinute: Number(event.target.value) })
                        }
                      />
                    )}
                  </FormField>
                  <FormField label="Slot length (minutes)">
                    {(props) => (
                      <SlotLengthSelect
                        {...props}
                        minutes={rule.slotMinutes}
                        value={rule.slotMinutes}
                        onChange={(event) =>
                          update(rule.id, { slotMinutes: Number(event.target.value) })
                        }
                      />
                    )}
                  </FormField>
                  <FormField label="Visit mode">
                    {(props) => (
                      <Select
                        {...props}
                        value={rule.visitMode}
                        onChange={(event) =>
                          update(rule.id, { visitMode: event.target.value as Mode })
                        }
                      >
                        {Object.entries(modes).map(([id, label]) => (
                          <option key={id} value={id}>
                            {label}
                          </option>
                        ))}
                      </Select>
                    )}
                  </FormField>
                  <Button
                    tone="quiet"
                    type="button"
                    onClick={() =>
                      setBlocks((previous) => previous.filter(({ id }) => id !== rule.id))
                    }
                  >
                    Remove block
                  </Button>
                  {remainder > 0 && (
                    <p className="m-0 text-sm text-muted-foreground sm:col-span-full" role="status">
                      The last {remainder} {remainder === 1 ? 'minute' : 'minutes'} can&apos;t hold
                      a full slot.
                    </p>
                  )}
                </div>
              );
            })}
          <Button
            className="justify-self-start"
            tone="quiet"
            type="button"
            onClick={() => add(index + 1)}
          >
            Add time block
          </Button>
        </fieldset>
      ))}
      {invalid && <Notice alert>{problemMessage({ code: 'INVALID_AVAILABILITY_HOURS' })}</Notice>}
      {save.isError && <LoadError error={save.error} />}
      {save.isSuccess && <Notice>Weekly hours saved.</Notice>}
      <Button className="justify-self-start" type="submit" disabled={!hydrated || save.isPending}>
        Save weekly hours
      </Button>
    </form>
  );
}

export function WeeklyHours({
  path,
  branchId,
  today,
  canEdit,
  defaultSlotMinutes,
}: {
  path: DoctorPath;
  branchId: string;
  today: string;
  canEdit: boolean;
  defaultSlotMinutes: number;
}) {
  // Another branch starts again at its own today.
  const [chosen, setChosen] = useState({ branchId, on: today });
  const on = chosen.branchId === branchId ? chosen.on : today;
  const scope = useRowScope(path.doctorId);
  const rules = useQuery({
    queryKey: [...availabilityKey(path), 'rules', branchId, on],
    enabled: Boolean(on),
    queryFn: async ({ signal }) =>
      responseData(
        await apiClient.GET(rulesPath, {
          params: { path, query: { branchId, on } },
          signal,
        }),
      ),
  });
  return (
    <Card className="grid gap-4" aria-label="Weekly hours">
      <CardTitle>Weekly hours</CardTitle>
      <FormField label={canEdit ? 'Effective from' : 'Hours on'}>
        {(props) => (
          <Input
            {...props}
            className="max-w-48"
            type="date"
            value={on}
            onChange={(event) => setChosen({ branchId, on: event.target.value })}
          />
        )}
      </FormField>
      <KeptRows scope={scope} queries={[rules]} loading="Loading weekly hours.">
        {rules.isSuccess &&
          (canEdit ? (
            <RuleForm
              key={`${branchId}/${on}`}
              path={path}
              branchId={branchId}
              on={on}
              initial={rules.data}
              defaultSlotMinutes={defaultSlotMinutes}
            />
          ) : rules.data.length ? (
            <ul className="divide-y divide-border [&>li]:py-2.5">
              {rules.data.map((rule) => (
                <li key={rule.id}>
                  {weekdays[rule.isoWeekday - 1]} {clockTime(rule.startMinute)} –{' '}
                  {clockTime(rule.endMinute)}, {rule.slotMinutes} minutes, {modes[rule.visitMode]}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">No weekly hours on this date.</p>
          ))}
      </KeptRows>
    </Card>
  );
}
