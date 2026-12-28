'use client';

import { canonicalTimeZone, hasScope, rolePermissions, type RoleScope } from '@clinik/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { useBranches } from '@/features/m1/clinic-data';
import { canManageBranch } from '@/features/m1/permissions';
import { KeptRows } from '@/features/m1/kept-rows';
import { useRowScope } from '@/features/m1/row-scope';
import { useClinic } from '@/features/m1/shell';
import { FormDialog, ReadError, textField } from '@/features/m1/ui';
import { apiClient } from '@/lib/api-client/client';
import { checkResponse, inputProblem, responseData, resourceData } from '@/lib/api-client/problems';
import type { components } from '@/lib/api-client/schema';
import { LocalDateTimeFields, readLocalDateTime } from './availability-controls';
import {
  branchDate,
  clockFormatter,
  groupSlots,
  localInstant,
  mergeFreeSlots,
  weekEnd,
} from './availability-time';
import { availabilityKey, WeeklyHours, type DoctorPath } from './weekly-hours';

type Doctor = components['schemas']['DoctorDetailDto'];
type Branch = components['schemas']['BranchDto'];
type AvailabilityException = components['schemas']['AvailabilityExceptionDto'];
const exceptionsPath = '/api/v1/orgs/{orgId}/doctors/{doctorId}/availability-exceptions';
const exceptionPath = '/api/v1/orgs/{orgId}/doctors/{doctorId}/availability-exceptions/{id}';
const slotsPath = '/api/v1/orgs/{orgId}/branches/{branchId}/slots';
const manage = 'doctor.schedule.manage';

function canEditAvailability(
  roles: readonly RoleScope[],
  isSelf: boolean,
  branchId: string | null,
) {
  return (
    canManageBranch(roles, manage, branchId) ||
    (isSelf &&
      roles.some(
        ({ role, branchId: assigned }) =>
          (branchId === null || assigned === branchId) &&
          hasScope(rolePermissions[role][manage], 'Own'),
      ))
  );
}

function ExceptionDialog({
  path,
  branch,
  editableBranches,
  canEditAll,
  onClose,
}: {
  path: DoctorPath;
  branch: Branch;
  editableBranches: Branch[];
  canEditAll: boolean;
  onClose: () => void;
}) {
  const cache = useQueryClient();
  const [kind, setKind] = useState<AvailabilityException['kind']>('unavailable');
  const [branchId, setBranchId] = useState(canEditAll ? '' : branch.id);
  const scopedBranch = editableBranches.find(({ id }) => id === branchId);
  const timezone = canonicalTimeZone((scopedBranch ?? branch).timezone);
  return (
    <FormDialog
      title="Add availability exception"
      submit="Add exception"
      onClose={onClose}
      action={async (form) => {
        const startsAt = localInstant(readLocalDateTime(form, 'startsAt'), timezone);
        const endsAt = localInstant(readLocalDateTime(form, 'endsAt'), timezone);
        if (!startsAt || !endsAt || endsAt <= startsAt)
          throw inputProblem('INVALID_EXCEPTION_LOCAL_TIME');
        const reason = textField(form, 'reason');
        const { response, error } = await apiClient.POST(exceptionsPath, {
          params: { path },
          body: {
            kind,
            branchId: branchId || null,
            startsAt: startsAt.toISOString(),
            endsAt: endsAt.toISOString(),
            ...(reason && { reason }),
          },
        });
        checkResponse(response, error);
        await cache.invalidateQueries({ queryKey: availabilityKey(path) });
      }}
    >
      <FormField label="Exception type">
        {(props) => (
          <Select
            {...props}
            value={kind}
            onChange={(event) => {
              const next = event.target.value as AvailabilityException['kind'];
              setKind(next);
              if (next === 'extra' && !branchId) setBranchId(branch.id);
            }}
          >
            <option value="unavailable">Unavailable (leave)</option>
            <option value="extra">Extra hours</option>
          </Select>
        )}
      </FormField>
      <FormField label="Branch">
        {(props) => (
          <Select
            {...props}
            value={branchId}
            required={kind === 'extra'}
            onChange={(event) => setBranchId(event.target.value)}
          >
            {kind === 'unavailable' && canEditAll && <option value="">All branches</option>}
            {editableBranches.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </Select>
        )}
      </FormField>
      <p className="m-0 text-sm text-muted-foreground">Time zone {timezone}</p>
      <LocalDateTimeFields label="Starts at" name="startsAt" />
      <LocalDateTimeFields label="Ends at" name="endsAt" />
      <FormField label="Reason (optional)">
        {(props) => <Input {...props} name="reason" maxLength={500} />}
      </FormField>
    </FormDialog>
  );
}

function Exceptions({
  path,
  branch,
  branches,
  now,
  canEdit,
}: {
  path: DoctorPath;
  branch: Branch;
  branches: Branch[];
  now: Date;
  canEdit: (id: string | null) => boolean;
}) {
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<AvailabilityException>();
  const addButton = useRef<HTMLButtonElement>(null);
  const cache = useQueryClient();
  const from = now.toISOString();
  const to = new Date(now.getTime() + 31 * 86_400_000).toISOString();
  const editableBranches = branches.filter(({ status, id }) => status === 'active' && canEdit(id));
  const addAt = editableBranches.find(({ id }) => id === branch.id) ?? editableBranches[0];
  const exceptions = useQuery({
    queryKey: [...availabilityKey(path), 'exceptions', from, to],
    queryFn: async ({ signal }) =>
      responseData(
        await apiClient.GET(exceptionsPath, { params: { path, query: { from, to } }, signal }),
      ),
  });
  return (
    <Card className="grid gap-3" aria-label="Availability exceptions">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <CardTitle>Exceptions for the next 31 days</CardTitle>
        {addAt && (
          <Button type="button" tone="quiet" ref={addButton} onClick={() => setAdding(true)}>
            Add exception
          </Button>
        )}
      </div>
      {exceptions.isPending && <LoadingSkeleton label="Loading availability exceptions." />}
      {exceptions.isError && <ReadError error={exceptions.error} />}
      {exceptions.isSuccess &&
        (exceptions.data.length ? (
          <ul className="m-0 grid list-none gap-2 p-0">
            {exceptions.data.map((item) => {
              const scope = branches.find(({ id }) => id === item.branchId);
              const timezone = canonicalTimeZone((scope ?? branch).timezone);
              const date = new Intl.DateTimeFormat('en-IN', {
                dateStyle: 'medium',
                timeZone: timezone,
              });
              const time = clockFormatter(timezone);
              const format = (value: string) => {
                const instant = new Date(value);
                return `${date.format(instant)}, ${time(instant)}`;
              };
              return (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-panel p-3.5"
                >
                  <div className="grid gap-1 wrap-anywhere">
                    <strong>
                      {item.kind === 'extra' ? 'Extra hours' : 'Unavailable'} ·{' '}
                      {scope?.name ?? 'All branches'}
                    </strong>
                    <span>
                      {format(item.startsAt)} – {format(item.endsAt)} ({timezone})
                    </span>
                    {item.reason && <span>{item.reason}</span>}
                  </div>
                  {canEdit(item.branchId) && (
                    <Button type="button" tone="quiet" onClick={() => setRemoving(item)}>
                      Delete exception
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No upcoming exceptions.</p>
        ))}
      {adding && addAt && (
        <ExceptionDialog
          path={path}
          branch={addAt}
          editableBranches={editableBranches}
          canEditAll={canEdit(null)}
          onClose={() => setAdding(false)}
        />
      )}
      {removing && (
        <FormDialog
          title="Delete availability exception"
          submit="Delete exception"
          message="Remove this exception from the doctor’s schedule?"
          returnFocus={addButton}
          onClose={() => setRemoving(undefined)}
          action={async () => {
            const { response, error } = await apiClient.DELETE(exceptionPath, {
              params: { path: { ...path, id: removing.id } },
            });
            checkResponse(response, error);
            await cache.invalidateQueries({ queryKey: availabilityKey(path) });
          }}
        />
      )}
    </Card>
  );
}

function SlotPreview({ path, branch, now }: { path: DoctorPath; branch: Branch; now: Date }) {
  const timezone = canonicalTimeZone(branch.timezone);
  const from = now.toISOString();
  const to = weekEnd(now, timezone).toISOString();
  const scope = useRowScope(path.doctorId);
  const slots = useQuery({
    queryKey: [...availabilityKey(path), 'slots', branch.id, from, to],
    queryFn: async ({ signal }) =>
      resourceData(
        await apiClient.GET(slotsPath, {
          params: {
            path: { orgId: path.orgId, branchId: branch.id },
            query: { doctorId: path.doctorId, from, to },
          },
          signal,
        }),
      ),
  });
  const day = new Intl.DateTimeFormat('en', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });
  const time = clockFormatter(timezone);
  return (
    <Card className="grid gap-3" aria-label="Free slots">
      <CardTitle>Free slots for the next 7 days</CardTitle>
      <p className="m-0 text-sm text-muted-foreground">{timezone}</p>
      <KeptRows scope={scope} queries={[slots]} loading="Loading free slots.">
        {slots.isSuccess &&
          (slots.data.items.length ? (
            <div className="grid gap-3">
              {groupSlots(slots.data.items, timezone).map(([date, items]) => (
                <div key={date}>
                  <h3 className="m-0 text-sm font-semibold">
                    {day.format(new Date(`${date}T12:00:00Z`))}
                  </h3>
                  <ul className="divide-y divide-border pt-1">
                    {mergeFreeSlots(items).map(({ start, end, slotMinutes, visitMode, slots }) => (
                      <li key={start}>
                        <details>
                          <summary className="cursor-pointer py-3">
                            {time(start)} – {time(end)} · {slotMinutes}-min slots · {slots.length}{' '}
                            free
                            {visitMode !== 'both' &&
                              (visitMode === 'video' ? ' · Video' : ' · In person')}{' '}
                            <span className="ml-1 font-medium text-primary">Show slots</span>
                          </summary>
                          <p className="pb-3 pl-4 text-muted-foreground">
                            {slots.map((start) => time(start)).join(' · ')}
                          </p>
                        </details>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">No free slots in this period.</p>
          ))}
      </KeptRows>
    </Card>
  );
}

export function DoctorAvailability({ orgId, doctor }: { orgId: string; doctor: Doctor }) {
  const { roles, user } = useClinic();
  const query = useBranches(orgId);
  const [branchId, setBranchId] = useState('');
  const [now] = useState(() => new Date());
  const branches = query.data ?? [];
  const assigned = branches.filter(
    ({ id, status }) => status === 'active' && doctor.branchIds.includes(id),
  );
  const branch = assigned.find(({ id }) => id === branchId) ?? assigned[0];
  const path = { orgId, doctorId: doctor.id };
  const canEdit = (id: string | null) => canEditAvailability(roles, user.id === doctor.userId, id);

  return (
    <section className="mt-6 grid gap-4" aria-labelledby="doctor-availability-heading">
      <h2 id="doctor-availability-heading" className="m-0 text-xl font-semibold">
        Availability
      </h2>
      {query.isPending && <LoadingSkeleton label="Loading branches." />}
      {query.isError && <ReadError error={query.error} />}
      {query.isSuccess &&
        (branch ? (
          <>
            <FormField label="Schedule branch" className="max-w-sm">
              {(props) => (
                <Select
                  {...props}
                  value={branch.id}
                  onChange={(event) => setBranchId(event.target.value)}
                >
                  {assigned.map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </Select>
              )}
            </FormField>
            <WeeklyHours
              path={path}
              branchId={branch.id}
              today={branchDate(now, branch.timezone)}
              canEdit={canEdit(branch.id)}
              defaultSlotMinutes={doctor.defaultSlotMinutes}
            />
            <Exceptions
              key={`exceptions-${branch.id}`}
              path={path}
              branch={branch}
              branches={branches}
              now={now}
              canEdit={(id) =>
                (id === null || assigned.some((row) => row.id === id)) && canEdit(id)
              }
            />
            <SlotPreview path={path} branch={branch} now={now} />
          </>
        ) : (
          <p className="text-sm text-muted-foreground">No active branch assignments.</p>
        ))}
    </section>
  );
}
