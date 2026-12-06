'use client';

import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Permission, RoleScope } from '@clinik/shared';
import { hasScope, rolePermissions } from '@clinik/shared';
import { branchDate, formatMinute, localInstant } from '@/features/doctors/availability-time';
import { doctorsKey, doctorsPath } from '@/features/doctors/list';
import { clinicKey } from '@/features/m1/clinic-data';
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

export function calendarToday(timezone: string) {
  return branchDate(new Date(), timezone);
}

export function displayDay(date: string) {
  return new Intl.DateTimeFormat('en', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${date}T00:00:00Z`));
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
  complete: '/api/v1/orgs/{orgId}/appointments/{id}/complete',
} as const;

export type SimpleAction = keyof typeof simpleActions;
export const actionLabels: Record<SimpleAction, string> = {
  confirm: 'Confirm',
  'check-in': 'Check in',
  'no-show': 'Mark no-show',
  complete: 'Complete',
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
    'check-in': attendance && movable,
    'no-show': attendance && movable && Date.parse(appointment.startsAt) < now,
    complete:
      (appointment.status === 'checked_in' || appointment.status === 'in_progress') &&
      mayAct(roles, 'appointment.complete', appointment.branchId, own),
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
