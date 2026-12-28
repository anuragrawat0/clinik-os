'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { useHydrated } from '@/components/auth/use-hydrated';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { useRefreshAppointments } from '@/features/appointments/appointment-data';
import { clinicalTime } from '@/features/emr/emr-data';
import { EncounterWorkspace } from '@/features/emr/encounter-workspace';
import { ChartContent } from '@/features/emr/patient-chart';
import { PatientIdentity } from '@/features/emr/patient-identity';
import { useClinic } from '@/features/m1/shell';
import { Heading, LoadError, ReadError } from '@/features/m1/ui';
import { apiClient } from '@/lib/api-client/client';
import { checkResponse, isProblem, resourceData } from '@/lib/api-client/problems';
import { useSingleFlightSubmit } from '@/lib/use-single-flight-submit';
import { CallPanel, Chat } from './call';
import { staffParams, type Visit } from './video-data';

function ChartSummary({ orgId, id }: { orgId: string; id: string }) {
  const chart = useQuery({
    queryKey: ['video-chart', orgId, id],
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) =>
      resourceData(
        await apiClient.GET('/api/v1/orgs/{orgId}/video-sessions/{id}/chart', {
          params: staffParams(orgId, id),
          signal,
        }),
      ),
  });
  return (
    <Card className="grid gap-3" aria-label="Chart summary">
      <CardTitle>Chart summary</CardTitle>
      {chart.data && <PatientIdentity patient={chart.data} />}
      {chart.isPending && <LoadingSkeleton label="Loading chart summary" rows={3} />}
      {chart.isError && <ReadError error={chart.error} />}
      {chart.data && (
        <details className="[&_section]:rounded-lg [&_section]:bg-panel [&_section]:p-3.5">
          <summary className="cursor-pointer py-3 font-semibold text-primary">
            View full chart
          </summary>
          <ChartContent
            chart={chart.data}
            orgId={orgId}
            source={{ sessionId: id }}
            reload={chart.refetch}
            audit={false}
          />
        </details>
      )}
    </Card>
  );
}

function Room({
  appointmentId,
  visit,
  refresh,
}: {
  appointmentId: string;
  visit: Visit;
  refresh: () => Promise<unknown>;
}) {
  const { organizationId: orgId, id } = visit;
  const run = useSingleFlightSubmit();
  const hydrated = useHydrated();
  const refreshAppointments = useRefreshAppointments(orgId);
  const start = useMutation({
    gcTime: 0,
    mutationFn: async () =>
      resourceData(
        await apiClient.POST('/api/v1/orgs/{orgId}/appointments/{id}/encounter', {
          params: staffParams(orgId, appointmentId),
        }),
      ),
    onSuccess: async () => {
      await refresh();
      await refreshAppointments();
    },
    onError: async (error) => {
      if (isProblem(error, 'ENCOUNTER_ALREADY_EXISTS')) await refresh();
    },
  });
  const end = useMutation({
    gcTime: 0,
    mutationFn: async () => {
      const { response, error } = await apiClient.POST(
        '/api/v1/orgs/{orgId}/video-sessions/{id}/end',
        {
          params: staffParams(orgId, id),
        },
      );
      checkResponse(response, error);
    },
    onSuccess: refresh,
    onError: refresh,
  });
  const busy = start.isPending || end.isPending;
  const chatAvailable =
    visit.canChat ||
    (['ended', 'expired'].includes(visit.state) &&
      Date.parse(visit.serverNow) >= Date.parse(visit.opensAt));

  return (
    <div>
      <Heading
        title="Consultation room"
        detail={
          <p className="text-muted-foreground">
            {visit.branch} · {clinicalTime(visit.startsAt, visit.timezone)} · {visit.timezone}
          </p>
        }
        actions={
          visit.canStart && (
            <Button
              type="button"
              disabled={!hydrated || busy}
              onClick={() => void run(() => start.mutateAsync())}
            >
              Start visit
            </Button>
          )
        }
      />
      {start.isError && !isProblem(start.error, 'ENCOUNTER_ALREADY_EXISTS') && (
        <LoadError error={start.error} />
      )}
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        {/* Beside the side panel, the call and End call stay in view, no taller than a short window. */}
        <CallPanel
          className="lg:sticky lg:top-4 lg:[&_iframe]:max-h-[calc(100dvh-7.5rem)]"
          visit={visit}
          patient={false}
          closeConfirmed={!end.isPending && !end.isError}
          endedMessage={end.isSuccess ? 'The call has ended.' : 'This call has ended'}
          action={
            (visit.canChat || end.isError || end.isPending) && (
              <Button
                type="button"
                tone="quiet"
                disabled={!hydrated || busy}
                onClick={() => void run(() => end.mutateAsync())}
              >
                End call
              </Button>
            )
          }
          notice={
            end.isError &&
            (isProblem(end.error, 'DAILY_UNAVAILABLE') ? (
              <p role="alert" className="rounded-md bg-danger px-3.5 py-3 text-danger-foreground">
                The provider could not close the room. Select End call again to retry.
              </p>
            ) : (
              <LoadError error={end.error} />
            ))
          }
        />
        <aside className="grid min-w-0 gap-4" aria-label="Consultation side panel">
          <ChartSummary orgId={orgId} id={id} />
          {chatAvailable && <Chat key={id} visit={visit} patient={false} />}
          {visit.visitStarted && (
            <EncounterWorkspace
              key={appointmentId}
              id={appointmentId}
              fromAppointment
              compact
              onCompleted={refresh}
            />
          )}
        </aside>
      </div>
    </div>
  );
}

export function DoctorRoom({ appointmentId }: { appointmentId: string }) {
  const { organizationId: orgId } = useClinic().membership;
  const room = useQuery({
    queryKey: ['consultation-room', orgId, appointmentId],
    gcTime: 0,
    retry: false,
    refetchInterval: 3000,
    queryFn: async ({ signal }) =>
      resourceData(
        await apiClient.GET('/api/v1/orgs/{orgId}/appointments/{id}/video-session', {
          params: staffParams(orgId, appointmentId),
          signal,
        }),
      ),
  });
  if (room.isPending) return <LoadingSkeleton label="Loading consultation room" rows={4} />;
  if (!room.data || isProblem(room.error, 'NOT_FOUND') || isProblem(room.error, 'FORBIDDEN'))
    return <ReadError error={room.error} />;
  return (
    <>
      {room.isError && <ReadError error={room.error} />}
      <Room appointmentId={appointmentId} visit={room.data} refresh={room.refetch} />
    </>
  );
}
