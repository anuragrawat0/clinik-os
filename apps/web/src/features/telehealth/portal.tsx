'use client';

import { useQuery } from '@tanstack/react-query';
import { useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { clinicalTime } from '@/features/emr/emr-data';
import { useLogout } from '@/features/m1/session';
import { Heading, LoadError, ReadError } from '@/features/m1/ui';
import { apiClient } from '@/lib/api-client/client';
import { isProblem, resourceData } from '@/lib/api-client/problems';
import { useSingleFlightSubmit } from '@/lib/use-single-flight-submit';
import { CallPanel, Chat } from './call';
import { portalParams, portalPath } from './video-data';

export function PortalVisits() {
  const logout = useLogout();
  const run = useSingleFlightSubmit();
  const visits = useQuery({
    queryKey: ['portal', 'video-visits'],
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) =>
      resourceData(await apiClient.GET('/api/v1/portal/video-visits', { signal })),
  });
  return (
    <main className="mx-auto grid max-w-3xl gap-4 px-4 py-8">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Heading title="My video visits" />
        <Button
          type="button"
          tone="quiet"
          disabled={logout.isPending}
          onClick={() => void run(() => logout.mutateAsync())}
        >
          Sign out
        </Button>
      </div>
      <a className="text-primary underline underline-offset-4" href="/portal/invoices">
        My invoices
      </a>
      {logout.isError && <LoadError error={logout.error} />}
      {visits.isPending && <LoadingSkeleton label="Loading video visits" rows={3} />}
      {visits.isError && <ReadError error={visits.error} />}
      {visits.data?.length === 0 && <p>You have no upcoming video visits.</p>}
      {visits.data?.map((visit) => (
        <Card key={visit.id} className="grid justify-items-start gap-2">
          <CardTitle>{visit.clinic}</CardTitle>
          <p>
            {visit.branch} · {clinicalTime(visit.startsAt, visit.timezone)} · {visit.timezone}
          </p>
          <a
            className="font-semibold text-primary underline underline-offset-4"
            href={portalPath(visit.organizationId, visit.id)}
          >
            Open video visit
          </a>
        </Card>
      ))}
    </main>
  );
}

export function PortalJoin({ clinicId, sessionId }: { clinicId: string; sessionId: string }) {
  const previous = useRef('');
  const room = useQuery({
    queryKey: ['portal', 'video-room', clinicId, sessionId],
    gcTime: 0,
    retry: false,
    refetchInterval: 3000,
    queryFn: async ({ signal }) => {
      const result = await apiClient.GET('/api/v1/portal/clinics/{clinicId}/video-sessions/{id}', {
        params: portalParams(clinicId, sessionId),
        headers: previous.current ? { 'X-Visit-Revision': previous.current } : {},
        signal,
      });
      previous.current = result.response.headers.get('X-Visit-Revision') ?? '';
      return resourceData(result);
    },
  });
  const visit =
    isProblem(room.error, 'NOT_FOUND') || isProblem(room.error, 'FORBIDDEN')
      ? undefined
      : room.data;
  const chatAvailable =
    visit &&
    (visit.canChat ||
      (['ended', 'expired'].includes(visit.state) &&
        Date.parse(visit.serverNow) >= Date.parse(visit.opensAt)));
  return (
    <main className="mx-auto grid max-w-4xl gap-4 px-4 py-8">
      <a className="text-primary underline underline-offset-4" href="/portal">
        My video visits
      </a>
      <Heading title="Join video visit" />
      {room.isPending && <LoadingSkeleton label="Loading video visit" rows={4} />}
      {room.isError && <ReadError error={room.error} />}
      {visit && (
        <>
          <p>
            {visit.clinic} · {visit.branch} · {clinicalTime(visit.startsAt, visit.timezone)} ·{' '}
            {visit.timezone}
          </p>
          <CallPanel visit={visit} patient />
          {chatAvailable && <Chat key={visit.id} visit={visit} patient />}
        </>
      )}
    </main>
  );
}
