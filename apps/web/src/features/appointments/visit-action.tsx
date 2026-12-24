'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { useHydrated } from '@/components/auth/use-hydrated';
import { Button } from '@/components/ui/button';
import { clinicPath, useClinic } from '@/features/m1/shell';
import { LoadError } from '@/features/m1/ui';
import { apiClient } from '@/lib/api-client/client';
import { isProblem, resourceData } from '@/lib/api-client/problems';
import { useSingleFlightSubmit } from '@/lib/use-single-flight-submit';
import { mayAct, useRefreshAppointments, type Appointment } from './appointment-data';

export function VisitAction({ appointment, own }: { appointment: Appointment; own: boolean }) {
  const { membership, roles } = useClinic();
  const orgId = membership.organizationId;
  const router = useRouter();
  const run = useSingleFlightSubmit();
  const hydrated = useHydrated();
  const refresh = useRefreshAppointments(orgId);
  const href = `${clinicPath(membership.organizationSlug)}/appointments/${appointment.id}/encounter`;
  const start = useMutation({
    gcTime: 0,
    mutationFn: async () =>
      resourceData(
        await apiClient.POST('/api/v1/orgs/{orgId}/appointments/{id}/encounter', {
          params: { path: { orgId, id: appointment.id } },
        }),
      ),
    onSuccess: () => {
      void refresh();
      router.push(href);
    },
    onError: (error) => {
      if (isProblem(error, 'ENCOUNTER_ALREADY_EXISTS')) {
        void refresh();
        router.push(href);
      }
    },
  });
  if (!mayAct(roles, 'clinical.write', appointment.branchId, own)) return null;
  if (appointment.visitMode === 'video') {
    if (
      !['scheduled', 'confirmed', 'checked_in', 'in_progress', 'completed'].includes(
        appointment.status,
      )
    )
      return null;
    return (
      <a
        className="inline-flex min-h-11 items-center font-semibold text-primary hover:underline"
        href={`${clinicPath(membership.organizationSlug)}/appointments/${appointment.id}/room`}
      >
        Consultation room
      </a>
    );
  }
  if (appointment.status === 'in_progress') {
    return (
      <Link
        className="inline-flex min-h-11 items-center font-semibold text-primary hover:underline"
        href={href}
      >
        Continue visit
      </Link>
    );
  }
  if (appointment.status !== 'checked_in') return null;
  return (
    <>
      <Button
        type="button"
        disabled={!hydrated || start.isPending}
        onClick={() => void run(() => start.mutateAsync())}
      >
        Start visit
      </Button>
      {start.isError && <LoadError error={start.error} />}
    </>
  );
}
