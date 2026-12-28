'use client';

import { canonicalTimeZone } from '@clinik/shared';
import { useMutation } from '@tanstack/react-query';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useHydrated } from '@/components/auth/use-hydrated';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { clockFormatter, groupSlots } from '@/features/doctors/availability-time';
import { MyOpenVisits } from '@/features/emr/lab-workspace';
import { canManageBranch, hasPermission, hasTodayRole } from '@/features/m1/permissions';
import { KeptRows } from '@/features/m1/kept-rows';
import { useRowScope } from '@/features/m1/row-scope';
import { clinicPath, useClinic } from '@/features/m1/shell';
import { Empty, Heading, LoadError, LoadMore, ReadError, Unavailable } from '@/features/m1/ui';
import { useSingleFlightSubmit } from '@/lib/use-single-flight-submit';
import {
  type Appointment,
  type Doctor,
  type SimpleAction,
  actionLabels,
  actionNames,
  appointmentActions,
  branchDay,
  calendarRange,
  calendarToday,
  displayDay,
  mayAct,
  performAction,
  useAppointmentBranches,
  useAppointments,
  useCalendarDoctors,
  useNow,
  useRefreshAppointments,
} from './appointment-data';
import { AppointmentStatusBadge, BranchPicker, visitModeLabel } from './appointment-ui';
import { AppointmentDrawer } from './appointment-drawer';
import { BookingDialog } from './booking-dialog';
import { VisitAction } from './visit-action';

type Branch = { id: string; name: string; timezone: string };

function Timing({ item, timezone }: { item: Appointment; timezone: string }) {
  const clock = clockFormatter(timezone);
  return (
    <span>
      {clock(new Date(item.startsAt))} to {clock(new Date(item.endsAt))}
    </span>
  );
}

function CalendarGrid({
  doctors,
  items,
  date,
  days,
  timezone,
  onOpen,
}: {
  doctors: Doctor[];
  items: Appointment[];
  date: string;
  days: number;
  timezone: string;
  onOpen: (item: Appointment, element: HTMLElement) => void;
}) {
  const names = new Map(doctors.map((doctor) => [doctor.id, doctor.displayName]));
  for (const item of items)
    if (!names.has(item.doctorId)) names.set(item.doctorId, item.doctorName);
  if (!names.size) return <Empty>No doctors are assigned to this branch.</Empty>;
  const dated = new Map(groupSlots(items, timezone));
  return (
    <div
      className="overflow-x-auto rounded-xl bg-card [container:page-table/inline-size]"
      tabIndex={0}
      aria-label="Branch appointments"
    >
      <table role="table" className="calendar-table w-full border-collapse text-left text-sm">
        <thead>
          <tr role="row">
            <th
              role="columnheader"
              scope="col"
              className="px-[22px] py-3 font-medium text-subtle-foreground"
            >
              Date
            </th>
            {[...names].map(([id, name]) => (
              <th
                key={id}
                role="columnheader"
                scope="col"
                className="min-w-44 border-l border-border px-3 py-3 font-semibold"
              >
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: days }, (_, index) => {
            const day = branchDay(date, index);
            const daily = dated.get(day) ?? [];
            return (
              <tr
                key={day}
                role="row"
                data-empty={!daily.length || undefined}
                className="border-t border-border align-top"
              >
                <th
                  role="rowheader"
                  scope="row"
                  className="px-[22px] py-3.5 font-semibold whitespace-nowrap"
                >
                  {displayDay(day)}
                </th>
                {[...names].map(([id, name]) => {
                  const booked = daily.filter(({ doctorId }) => doctorId === id);
                  return (
                    <td
                      key={id}
                      role="cell"
                      data-doctor={name}
                      data-empty={!booked.length || undefined}
                      className="border-l border-border p-2"
                    >
                      <div className="grid gap-2">
                        {booked.map((item) => (
                          <Button
                            key={item.id}
                            type="button"
                            tone="ghost"
                            className="grid justify-start justify-items-start gap-1 bg-panel px-3 py-2.5 text-left font-normal stacked:grid-cols-[minmax(0,1fr)_auto] stacked:justify-stretch stacked:items-center stacked:[&>:last-child]:col-start-2 stacked:[&>:last-child]:row-span-2 stacked:[&>:last-child]:row-start-1"
                            onClick={(event) => onOpen(item, event.currentTarget)}
                          >
                            <Timing item={item} timezone={timezone} />
                            <span className="font-semibold text-primary wrap-anywhere">
                              {item.patientName}
                            </span>
                            <AppointmentStatusBadge status={item.status} />
                          </Button>
                        ))}
                      </div>
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function TodayRow({
  item,
  timezone,
  own,
  onOpen,
}: {
  item: Appointment;
  timezone: string;
  own: boolean;
  onOpen: (item: Appointment, element: HTMLElement) => void;
}) {
  const { membership, roles } = useClinic();
  const orgId = membership.organizationId;
  const run = useSingleFlightSubmit();
  const refresh = useRefreshAppointments(orgId);
  const hydrated = useHydrated();
  const allowed = appointmentActions(item, roles, own);
  const change = useMutation({
    mutationFn: (action: SimpleAction) => performAction(orgId, item.id, action),
    onSuccess: refresh,
  });
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 border-b border-border py-2 last:border-b-0 lg:grid-cols-[14fr_30fr_14fr_19fr_23fr]">
      <span className="font-semibold">{clockFormatter(timezone)(new Date(item.startsAt))}</span>
      <button
        type="button"
        className="col-start-1 row-start-2 inline-flex min-h-11 cursor-pointer items-center justify-self-start border-0 bg-transparent p-0 text-left font-sans text-sm font-semibold wrap-anywhere text-primary hover:underline lg:col-start-2 lg:row-start-1"
        onClick={(event) => onOpen(item, event.currentTarget)}
      >
        {item.patientName}
      </button>
      <span className="col-start-2 row-start-2 text-right text-muted-foreground lg:col-start-3 lg:row-start-1 lg:text-left">
        {visitModeLabel(item.visitMode)}
      </span>
      <span className="col-start-2 row-start-1 justify-self-end lg:col-start-4 lg:justify-self-start">
        <AppointmentStatusBadge status={item.status} />
      </span>
      <div className="col-span-2 flex flex-wrap items-center gap-2 empty:hidden lg:col-span-1 lg:col-start-5 lg:row-start-1 lg:justify-end">
        <VisitAction appointment={item} own={own} />
        {!hasPermission(roles, 'clinical.read') &&
          canManageBranch(roles, 'lab.order.read', item.branchId) &&
          ['in_progress', 'completed'].includes(item.status) && (
            <Link
              className="inline-flex min-h-11 items-center font-semibold text-primary hover:underline"
              href={`${clinicPath(membership.organizationSlug)}/appointments/${item.id}/lab-status`}
            >
              Lab status
            </Link>
          )}
        {actionNames
          .filter((action) => allowed[action])
          .map((action) => (
            <Button
              key={action}
              type="button"
              tone="quiet"
              disabled={!hydrated || change.isPending}
              onClick={() => void run(() => change.mutateAsync(action))}
            >
              {actionLabels[action]}
            </Button>
          ))}
      </div>
      {change.isError && (
        <div className="col-span-full">
          <LoadError error={change.error} />
        </div>
      )}
    </li>
  );
}

function TodayAppointments({
  items,
  doctors,
  timezone,
  onOpen,
}: {
  items: Appointment[];
  doctors: Doctor[];
  timezone: string;
  onOpen: (item: Appointment, element: HTMLElement) => void;
}) {
  const { user } = useClinic();
  const mine = new Set(doctors.filter(({ userId }) => userId === user.id).map(({ id }) => id));
  const groups = new Map<string, Appointment[]>();
  for (const item of [...items].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))) {
    const group = groups.get(item.doctorId);
    if (group) group.push(item);
    else groups.set(item.doctorId, [item]);
  }
  return (
    <section aria-label="Today’s appointments" className="grid gap-4">
      {[...groups].map(([doctorId, group]) => (
        <Card key={doctorId} aria-label={group[0].doctorName} className="pb-2 sm:pt-5 sm:pb-2.5">
          <h3 className="m-0 mb-1.5 text-xl leading-7 font-semibold">{group[0].doctorName}</h3>
          <ul className="m-0 list-none p-0">
            {group.map((item) => (
              <TodayRow
                key={item.id}
                item={item}
                timezone={timezone}
                own={mine.has(doctorId)}
                onOpen={onOpen}
              />
            ))}
          </ul>
        </Card>
      ))}
      {!groups.size && (
        <Card>
          <p className="m-0 text-muted-foreground">No appointments today.</p>
        </Card>
      )}
    </section>
  );
}

/** Today reads every page: it needs each doctor's user to decide who may act. */
function useBranchDoctors(orgId: string, branchId: string, today: boolean) {
  const query = useCalendarDoctors(orgId, branchId, !today);
  const { fetchNextPage, hasNextPage, isFetching, isFetchNextPageError } = query;
  useEffect(() => {
    if (today && hasNextPage && !isFetching && !isFetchNextPageError) void fetchNextPage();
  }, [fetchNextPage, hasNextPage, isFetching, isFetchNextPageError, today]);
  return { query, doctors: query.data?.pages.flatMap(({ items }) => items) ?? [] };
}

/** Shown when the calendar would let this user book: for any doctor, or for their own profile. */
function BookingLink({ branchId }: { branchId: string }) {
  const { membership, roles, user } = useClinic();
  // BranchSchedule loads the remaining pages into the same cached query.
  const query = useCalendarDoctors(membership.organizationId, branchId, false);
  const doctors = query.data?.pages.flatMap(({ items }) => items) ?? [];
  const bookable = doctors.some(
    ({ isActive, userId }) =>
      isActive && mayAct(roles, 'appointment.manage', branchId, userId === user.id),
  );
  if (!bookable) return null;
  return (
    <Button asChild>
      <Link href={`${clinicPath(membership.organizationSlug)}/calendar`}>Book appointment</Link>
    </Button>
  );
}

function BranchSchedule({
  branch,
  today,
  todayDate,
}: {
  branch: Branch;
  today: boolean;
  todayDate: string;
}) {
  const { membership, roles, user } = useClinic();
  const orgId = membership.organizationId;
  const timezone = canonicalTimeZone(branch.timezone);
  // Another branch starts again at its own today, but this list stays mounted to keep its rows.
  const initial = {
    branchId: branch.id,
    date: calendarToday(timezone),
    days: 1,
    booking: false,
    detail: undefined as string | undefined,
  };
  const [chosen, choose] = useState(initial);
  const view = chosen.branchId === branch.id ? chosen : initial;
  const { date, days, booking, detail } = view;
  const change = (next: Partial<typeof initial>) => choose({ ...view, ...next });
  const setDate = (date: string) => change({ date });
  const scope = useRowScope(today ? 'today' : 'calendar');
  const opener = useRef<HTMLElement>(null);
  const viewDate = today ? todayDate : date;
  const range = calendarRange(viewDate, timezone, days);
  const list = useAppointments(orgId, range && { branchId: branch.id, ...range }, today);
  const { query: doctorQuery, doctors } = useBranchDoctors(orgId, branch.id, today);
  const bookable = doctors.filter((doctor) =>
    mayAct(roles, 'appointment.manage', branch.id, doctor.userId === user.id),
  );
  const open = (item: Appointment, element: HTMLElement) => {
    opener.current = element;
    change({ detail: item.id });
  };

  return (
    <section className="grid gap-4" aria-label={branch.name}>
      {!today && (
        <Card className="grid gap-3">
          <p className="text-muted-foreground">{timezone}</p>
          <div className="grid grid-cols-2 items-end gap-3 sm:flex sm:flex-wrap">
            <FormField label="Calendar date">
              {(props) => (
                <Input
                  {...props}
                  type="date"
                  value={date}
                  onChange={(event) => setDate(event.target.value)}
                />
              )}
            </FormField>
            <FormField label="Calendar view">
              {(props) => (
                <Select
                  {...props}
                  value={days}
                  onChange={(event) => change({ days: Number(event.target.value) })}
                >
                  <option value={1}>Day</option>
                  <option value={7}>Week</option>
                </Select>
              )}
            </FormField>
            <Button
              type="button"
              tone="quiet"
              disabled={!date}
              aria-label="Previous period"
              onClick={() => setDate(branchDay(date, -days))}
            >
              Previous
            </Button>
            <Button
              type="button"
              tone="quiet"
              disabled={!date}
              aria-label="Next period"
              onClick={() => setDate(branchDay(date, days))}
            >
              Next
            </Button>
            <Button
              type="button"
              className="max-sm:col-span-2 sm:ml-auto"
              disabled={!bookable.length || !date}
              onClick={(event) => {
                opener.current = event.currentTarget;
                change({ booking: true });
              }}
            >
              Book appointment
            </Button>
          </div>
        </Card>
      )}
      <KeptRows
        scope={scope}
        queries={today ? [list] : [list, doctorQuery]}
        loading="Loading branch appointments"
        className="grid grid-cols-[minmax(0,1fr)] gap-4"
      >
        {list.data &&
          (today || !doctorQuery.isPending) &&
          (today ? (
            <TodayAppointments
              items={list.data}
              doctors={doctors}
              timezone={timezone}
              onOpen={open}
            />
          ) : (
            <CalendarGrid
              doctors={doctors}
              items={list.data}
              date={viewDate}
              days={days}
              timezone={timezone}
              onOpen={open}
            />
          ))}
      </KeptRows>
      {!today && doctorQuery.hasNextPage && (
        <LoadMore
          load={() => void doctorQuery.fetchNextPage()}
          busy={doctorQuery.isFetching}
          error={doctorQuery.isFetchNextPageError ? doctorQuery.error : null}
        />
      )}
      {booking && (
        <BookingDialog
          branch={{ ...branch, timezone }}
          doctors={bookable}
          date={date < calendarToday(timezone) ? calendarToday(timezone) : date}
          onClose={() => change({ booking: false })}
          returnFocus={opener}
        />
      )}
      {detail && (
        <AppointmentDrawer
          id={detail}
          doctors={doctors}
          readOnly={today}
          onClose={() => change({ detail: undefined })}
          returnFocus={opener}
        />
      )}
    </section>
  );
}

function Schedule({ today }: { today: boolean }) {
  const { membership, roles } = useClinic();
  const { branches, options } = useAppointmentBranches(membership.organizationId, roles);
  const [selected, select] = useState<string>();
  const now = useNow(today);
  const branch = options.find(({ id }) => id === selected) ?? options[0];
  const todayDate = branch && calendarToday(canonicalTimeZone(branch.timezone), now);
  return (
    <>
      <Heading
        title={today ? 'Today' : 'Calendar'}
        detail={
          today &&
          todayDate && (
            <h2 className="m-0 text-sm font-normal text-muted-foreground">
              {displayDay(todayDate)}
            </h2>
          )
        }
        actions={
          !!options.length && (
            <div className="flex flex-wrap items-center gap-3">
              <BranchPicker options={options} value={branch?.id} onChange={select} />
              {today && branch && <BookingLink branchId={branch.id} />}
            </div>
          )
        }
      />
      {today && hasPermission(roles, 'clinical.read') && <MyOpenVisits />}
      {branches.isPending && <LoadingSkeleton label="Loading branches" />}
      {branches.isError && <ReadError error={branches.error} />}
      {branch && todayDate ? (
        <BranchSchedule branch={branch} today={today} todayDate={todayDate} />
      ) : (
        branches.isSuccess && (
          <Card>
            <p className="m-0 text-muted-foreground">No active branches are available.</p>
          </Card>
        )
      )}
    </>
  );
}

export function Calendar() {
  const { roles, user } = useClinic();
  return user.isPlatformAdmin || !hasPermission(roles, 'appointment.read') ? (
    <Unavailable />
  ) : (
    <Schedule today={false} />
  );
}

export function Today() {
  const { roles, user } = useClinic();
  return user.isPlatformAdmin || !hasTodayRole(roles) ? <Unavailable /> : <Schedule today />;
}
