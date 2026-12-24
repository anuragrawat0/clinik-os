'use client';

import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Permission, RoleScope } from '@clinik/shared';
import { hasScope, rolePermissions } from '@clinik/shared';
import { useEffect, useState } from 'react';
import { branchDate, formatMinute, localInstant } from '@/features/doctors/availability-time';
import { doctorsKey, doctorsPath } from '@/features/doctors/list';
import { clinicKey, useBranches } from '@/features/m1/clinic-data';
import { canManageBranch } from '@/features/m1/permissions';
import { apiClient } from '@/lib/api-client/client';
import { resourceData } from '@/lib/api-client/problems';
import type { components } from '@/lib/api-client/schema';

const appointmentsPath = '/api/v1/orgs/{orgId}/appointments';
const detailPath = '/api/v1/orgs/{orgId}/appointments/{id}';
const slotsPath = '/api/v1/orgs/{orgId}/branches/{branchId}/slots';
export const seriesPath = '/api/v1/orgs/{orgId}/appointment-series';
const appointmentKey = (orgId: string) => [...clinicKey(orgId), 'appointments'] as const;
const slotKey = (orgId: string) => [...clinicKey(orgId), 'slots'] as const;

type Schemas = components['schemas'];
export type Appointment = Schemas['AppointmentDto'];
export type Booking = Schemas['BookingDto'];
export type SeriesBooking = Schemas['SeriesBookingDto'];
export type CancellationCode = Schemas['CancellationDto']['reasonCode'];
export type Doctor = Schemas['DoctorDto'];
export type Mode = Booking['visitMode'];

export const statusLabel: Record<Appointment['status'], string> = {
  scheduled: 'Scheduled',
  confirmed: 'Confirmed',
  checked_in: 'Checked in',
  in_progress: 'In progress',
  completed: 'Completed',
  cancelled: 'Cancelled',
  no_show: 'No-show',
};

export function branchDay(date: string, days: number) {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
}

function dayStart(date: string, timezone: string) {
  // The first local instant may follow midnight on an offset transition.
  for (let minute = 0; minute < 1440; minute++) {
    const instant = localInstant(`${date}T${formatMinute(minute)}`, timezone);
    if (instant) return instant;
  }
  return undefined;
}

export function calendarRange(date: string, timezone: string, days: number) {
  if (!date) return undefined;
  const from = dayStart(date, timezone);
  const to =
    dayStart(branchDay(date, days), timezone) ?? dayStart(branchDay(date, days + 1), timezone);
  return from && to ? { from: from.toISOString(), to: to.toISOString() } : undefined;
}

export function calendarToday(timezone: string, now = new Date()) {
  return branchDate(now, timezone);
}

// The appointments API refuses a longer range (availabilityRangeMs in the API's slot engine).
const maxRangeMs = 31 * 86_400_000;

/** A 31-day month that gains an hour is longer than the API accepts, so it is read in two parts. */
export function appointmentRanges(
  date: string,
  timezone: string,
  days: number,
): { from: string; to: string }[] {
  const range = calendarRange(date, timezone, days);
  if (!range) return [];
  if (Date.parse(range.to) - Date.parse(range.from) <= maxRangeMs) return [range];
  const half = Math.ceil(days / 2);
  return [
    ...appointmentRanges(date, timezone, half),
    ...appointmentRanges(branchDay(date, half), timezone, days - half),
  ];
}

/** The current time, refreshed every 30 seconds while the page is visible. */
export function useNow(live = true) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!live) return;
    const update = () => {
      if (document.visibilityState === 'visible') setNow(new Date());
    };
    const timer = window.setInterval(update, 30_000);
    document.addEventListener('visibilitychange', update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, [live]);
  return now;
}

/** Active branches whose appointments these roles may read. */
export function useAppointmentBranches(orgId: string, roles: readonly RoleScope[], enabled = true) {
  const branches = useBranches(orgId, enabled);
  const options =
    branches.data?.filter(
      ({ id, status }) => status === 'active' && canManageBranch(roles, 'appointment.read', id),
    ) ?? [];
  return { branches, options };
}

export function displayDay(date: string) {
  return new Intl.DateTimeFormat('en', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${date}T00:00:00Z`));
}

const longDay = new Intl.DateTimeFormat('en-IN', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC',
});

export function displayLongDay(date: string) {
  return longDay.format(new Date(`${date}T00:00:00Z`));
}

type AppointmentQuery = { branchId?: string; patientId?: string; from: string; to: string };
export function useAppointments(orgId: string, query?: AppointmentQuery, poll = false) {
  return useQuery({
    queryKey: [...appointmentKey(orgId), 'list', query],
    enabled: !!query,
    gcTime: 0,
    refetchInterval: poll ? 30_000 : false,
    queryFn: async ({ signal }) =>
      resourceData(
        await apiClient.GET(appointmentsPath, {
          params: { path: { orgId }, query: query! },
          signal,
        }),
      ),
  });
}

/** Appointments across whole branch days, whatever the length of the period. */
export function useAppointmentDays(
  orgId: string,
  {
    branchId,
    timezone,
    date,
    days,
  }: { branchId: string; timezone: string; date: string; days: number },
  enabled = true,
) {
  return useQuery({
    queryKey: [...appointmentKey(orgId), 'days', branchId, timezone, date, days],
    enabled,
    gcTime: 0,
    refetchOnWindowFocus: true,
    queryFn: async ({ signal }) => {
      const parts = await Promise.all(
        appointmentRanges(date, timezone, days).map(async (range) =>
          resourceData(
            await apiClient.GET(appointmentsPath, {
              params: { path: { orgId }, query: { branchId, ...range } },
              signal,
            }),
          ),
        ),
      );
      // A visit that spans two parts is returned by both.
      return [...new Map(parts.flat().map((item) => [item.id, item])).values()];
    },
  });
}

export function useAppointment(orgId: string, id: string) {
  return useQuery({
    queryKey: [...appointmentKey(orgId), 'detail', id],
    gcTime: 0,
    queryFn: async ({ signal }) =>
      resourceData(await apiClient.GET(detailPath, { params: { path: { orgId, id } }, signal })),
  });
}

export function useCalendarDoctors(orgId: string, branchId: string, activeOnly = true) {
  return useInfiniteQuery({
    queryKey: [...doctorsKey(orgId), 'calendar', branchId, activeOnly],
    enabled: !!branchId,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }) =>
      resourceData(
        await apiClient.GET(doctorsPath, {
          params: {
            path: { orgId },
            query: { branchId, active: activeOnly ? true : undefined, cursor: pageParam },
          },
          signal,
        }),
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
}

export function useBookableSlots(
  orgId: string,
  branchId: string,
  doctorId: string,
  date: string,
  timezone: string,
  mode: Mode,
) {
  const range = calendarRange(date, timezone, 1);
  return useQuery({
    queryKey: [...slotKey(orgId), branchId, doctorId, date, mode],
    enabled: !!(doctorId && range),
    queryFn: async ({ signal }) => {
      const { from, to } = range!;
      const result = resourceData(
        await apiClient.GET(slotsPath, {
          params: {
            path: { orgId, branchId },
            query: {
              from,
              to: new Date(Date.parse(to) + 4 * 3_600_000).toISOString(),
              doctorId,
              mode,
            },
          },
          signal,
        }),
      );
      const starts = new Set<string>();
      return {
        items: result.items.filter(({ startsAt }) => {
          if (startsAt >= to || starts.has(startsAt)) return false;
          starts.add(startsAt);
          return true;
        }),
      };
    },
  });
}

export function useRefreshAppointments(orgId: string) {
  const cache = useQueryClient();
  return () =>
    Promise.all([
      cache.invalidateQueries({ queryKey: appointmentKey(orgId) }),
      cache.invalidateQueries({ queryKey: slotKey(orgId) }),
      cache.invalidateQueries({ queryKey: ['availability', orgId] }),
    ]);
}

export function mayAct(
  roles: readonly RoleScope[],
  permission: Permission,
  branchId: string,
  own: boolean,
) {
  return (
    canManageBranch(roles, permission, branchId) ||
    (own && roles.some(({ role }) => hasScope(rolePermissions[role][permission], 'Own')))
  );
}

export const simpleActions = {
  confirm: '/api/v1/orgs/{orgId}/appointments/{id}/confirm',
  'check-in': '/api/v1/orgs/{orgId}/appointments/{id}/check-in',
  'no-show': '/api/v1/orgs/{orgId}/appointments/{id}/no-show',
} as const;

export type SimpleAction = keyof typeof simpleActions;
export const actionLabels: Record<SimpleAction, string> = {
  confirm: 'Confirm',
  'check-in': 'Check in',
  'no-show': 'Mark no-show',
};
export const actionNames = Object.keys(actionLabels) as SimpleAction[];

export function appointmentActions(
  appointment: Appointment,
  roles: readonly RoleScope[],
  own: boolean,
  now = Date.now(),
) {
  const manage = mayAct(roles, 'appointment.manage', appointment.branchId, own);
  const attendance = mayAct(roles, 'appointment.check_in', appointment.branchId, own);
  const movable = appointment.status === 'scheduled' || appointment.status === 'confirmed';
  return {
    confirm: manage && appointment.status === 'scheduled',
    'check-in': attendance && movable && appointment.visitMode !== 'video',
    'no-show': attendance && movable && Date.parse(appointment.startsAt) < now,
    reschedule: manage && movable,
    cancel: manage && movable,
    cancelSeries:
      !!appointment.seriesId &&
      mayAct(roles, 'appointment.series.manage', appointment.branchId, own),
  };
}

export async function performAction(orgId: string, id: string, action: SimpleAction) {
  return resourceData(
    await apiClient.POST(simpleActions[action], { params: { path: { orgId, id } } }),
  );
}

export async function bookAppointment(
  orgId: string,
  key: string,
  booking: Booking | SeriesBooking,
) {
  if ('frequency' in booking)
    return resourceData(
      await apiClient.POST(seriesPath, { params: { path: { orgId } }, body: booking }),
    );
  return resourceData(
    await apiClient.POST(appointmentsPath, {
      params: { path: { orgId }, header: { 'Idempotency-Key': key } },
      body: booking,
    }),
  );
}
