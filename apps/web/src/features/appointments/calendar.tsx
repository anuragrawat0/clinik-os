'use client';

import { canonicalTimeZone } from '@clinik/shared';
import { useMutation } from '@tanstack/react-query';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useHydrated } from '@/components/auth/use-hydrated';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { clockFormatter, groupSlots } from '@/features/doctors/availability-time';
import { MyOpenVisits } from '@/features/emr/lab-workspace';
import { useBranches } from '@/features/m1/clinic-data';
import { canManageBranch, hasPermission, hasTodayRole } from '@/features/m1/permissions';
import { clinicPath, useClinic } from '@/features/m1/shell';
import { Heading, LoadError, LoadMore, ReadError, Unavailable } from '@/features/m1/ui';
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
  statusLabel,
  useAppointments,
  useCalendarDoctors,
  useRefreshAppointments,
} from './appointment-data';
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
  if (!names.size) return <p>No doctors are assigned to this branch.</p>;
  const dated = new Map(groupSlots(items, timezone));
  return (
    <div
      className="overflow-x-auto rounded-md border border-border"
      tabIndex={0}
      aria-label="Branch appointments"
    >
      <table className="w-full border-collapse text-left text-sm">
        <thead className="bg-muted">
          <tr>
            <th scope="col" className="px-3 py-2">
              Date
            </th>
            {[...names].map(([id, name]) => (
              <th key={id} scope="col" className="min-w-44 border-l border-border px-3 py-2">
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
              <tr key={day} className="border-t border-border align-top">
                <th scope="row" className="whitespace-nowrap px-3 py-3">
                  {displayDay(day)}
                </th>
                {[...names.keys()].map((id) => (
                  <td key={id} className="border-l border-border p-2">
                    <div className="grid gap-2">
                      {daily
                        .filter(({ doctorId }) => doctorId === id)
                        .map((item) => (
                          <Button
                            key={item.id}
                            type="button"
                            tone="quiet"
                            className="grid justify-items-start gap-0 text-left"
                            onClick={(event) => onOpen(item, event.currentTarget)}
                          >
                            <Timing item={item} timezone={timezone} />
                            <span>{item.patientName}</span>
                            <Badge>{statusLabel[item.status]}</Badge>
                          </Button>
                        ))}
                    </div>
                  </td>
                ))}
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
    <li className="grid gap-2 border-b border-border py-3 last:border-0 sm:grid-cols-[1fr_auto]">
      <div className="grid justify-items-start gap-1">
        <Timing item={item} timezone={timezone} />
        <button
          type="button"
          className="text-left font-semibold text-primary underline underline-offset-4"
          onClick={(event) => onOpen(item, event.currentTarget)}
        >
          {item.patientName}
        </button>
        <Badge>{statusLabel[item.status]}</Badge>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <VisitAction appointment={item} own={own} />
        {!hasPermission(roles, 'clinical.read') &&
          canManageBranch(roles, 'lab.order.read', item.branchId) &&
          ['in_progress', 'completed'].includes(item.status) && (
            <Link
              className="text-primary underline"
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
      {change.isError && <LoadError error={change.error} />}
    </li>
  );
}

function TodayAppointments({
  items,
  doctors,
  date,
  timezone,
  onOpen,
}: {
  items: Appointment[];
  doctors: Doctor[];
  date: string;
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
    <Card aria-label="Today’s appointments">
      <h2 className="font-semibold">{displayDay(date)}</h2>
      {[...groups].map(([doctorId, group]) => (
        <section key={doctorId} className="mt-4">
          <h3 className="font-semibold">{group[0].doctorName}</h3>
          <ul>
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
        </section>
      ))}
      {!groups.size && <p className="mt-3 text-sm text-muted-foreground">No appointments today.</p>}
    </Card>
  );
}

function BranchSchedule({ branch, today }: { branch: Branch; today: boolean }) {
  const { membership, roles, user } = useClinic();
  const orgId = membership.organizationId;
  const timezone = canonicalTimeZone(branch.timezone);
  const [date, setDate] = useState(() => calendarToday(timezone));
  const [todayDate, setTodayDate] = useState(() => calendarToday(timezone));
  const [days, setDays] = useState(1);
  const [booking, setBooking] = useState(false);
  const [detail, setDetail] = useState<string>();
  const opener = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!today) return;
    const updateDate = () => {
      if (document.visibilityState === 'visible') setTodayDate(calendarToday(timezone));
    };
    const timer = window.setInterval(updateDate, 30_000);
    document.addEventListener('visibilitychange', updateDate);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', updateDate);
    };
  }, [today, timezone]);
  const viewDate = today ? todayDate : date;
  const range = calendarRange(viewDate, timezone, days);
  const list = useAppointments(orgId, range && { branchId: branch.id, ...range }, today);
  const doctorQuery = useCalendarDoctors(orgId, branch.id, !today);
  const { fetchNextPage, hasNextPage, isFetching, isFetchNextPageError } = doctorQuery;
  useEffect(() => {
    if (today && hasNextPage && !isFetching && !isFetchNextPageError) void fetchNextPage();
  }, [fetchNextPage, hasNextPage, isFetching, isFetchNextPageError, today]);
  const doctors = doctorQuery.data?.pages.flatMap(({ items }) => items) ?? [];
  const bookable = doctors.filter((doctor) =>
    mayAct(roles, 'appointment.manage', branch.id, doctor.userId === user.id),
  );
  const open = (item: Appointment, element: HTMLElement) => {
    opener.current = element;
    setDetail(item.id);
  };

  return (
    <section className="grid gap-4" aria-label={branch.name}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className="text-sm text-muted-foreground">{timezone}</p>
        {!today && (
          <div className="flex flex-wrap items-end gap-2">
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
                  onChange={(event) => setDays(Number(event.target.value))}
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
              disabled={!bookable.length || !date}
              onClick={(event) => {
                opener.current = event.currentTarget;
                setBooking(true);
              }}
            >
              Book appointment
            </Button>
          </div>
        )}
      </div>
      {range && (list.isPending || (!today && doctorQuery.isPending)) && (
        <LoadingSkeleton label="Loading branch appointments" />
      )}
      {list.isError && <ReadError error={list.error} />}
      {!today && doctorQuery.isError && !doctorQuery.isFetchNextPageError && (
        <ReadError error={doctorQuery.error} />
      )}
      {list.data &&
        (today ? (
          <TodayAppointments
            items={list.data}
            doctors={doctors}
            date={viewDate}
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
          onClose={() => setBooking(false)}
          returnFocus={opener}
        />
      )}
      {detail && (
        <AppointmentDrawer
          id={detail}
          doctors={doctors}
          readOnly={today}
          onClose={() => setDetail(undefined)}
          returnFocus={opener}
        />
      )}
    </section>
  );
}

function Schedule({ today }: { today: boolean }) {
  const { membership, roles } = useClinic();
  const branches = useBranches(membership.organizationId);
  const [selected, select] = useState<string>();
  const options =
    branches.data?.filter(
      ({ id, status }) => status === 'active' && canManageBranch(roles, 'appointment.read', id),
    ) ?? [];
  const branch = options.find(({ id }) => id === selected) ?? options[0];
  return (
    <>
      <Heading title={today ? 'Today' : 'Calendar'} />
      {today && hasPermission(roles, 'clinical.read') && <MyOpenVisits />}
      {branches.isPending && <LoadingSkeleton label="Loading branches" />}
      {branches.isError && <ReadError error={branches.error} />}
      {!!options.length && (
        <div className="mb-4 max-w-sm">
          <FormField label="Branch">
            {(props) => (
              <Select
                {...props}
                value={branch?.id ?? ''}
                onChange={(event) => select(event.target.value)}
              >
                {options.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
        </div>
      )}
      {branch ? (
        <BranchSchedule key={branch.id} branch={branch} today={today} />
      ) : (
        branches.isSuccess && (
          <p className="text-sm text-muted-foreground">No active branches are available.</p>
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
