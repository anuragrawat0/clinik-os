'use client';

import { useQuery } from '@tanstack/react-query';
import { useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { clinicalTime } from '@/features/emr/emr-data';
import { useLogout } from '@/features/m1/session';
import { LoadError, ReadError } from '@/features/m1/ui';
import { linkStyle, PortalHeader, portalMain } from '@/features/portal/common';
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
    <>
      <PortalHeader
        title="My video visits"
        signOut={{ busy: logout.isPending, run: () => void run(() => logout.mutateAsync()) }}
      />
      <main className={portalMain}>
        <a className={linkStyle} href="/portal/invoices">
          My invoices
        </a>
        {logout.isError && <LoadError error={logout.error} />}
        {visits.isPending && <LoadingSkeleton label="Loading video visits" rows={3} />}
        {visits.isError && <ReadError error={visits.error} />}
        {visits.data?.length === 0 && (
          <p className="text-muted-foreground">You have no upcoming video visits.</p>
        )}
        {visits.data?.map((visit) => (
          <Card key={visit.id} className="grid gap-3 p-[18px]">
            <CardTitle>{visit.clinic}</CardTitle>
            <p className="text-muted-foreground">
              {visit.branch} · {clinicalTime(visit.startsAt, visit.timezone)} · {visit.timezone}
            </p>
            <Button asChild className="min-h-12 rounded-lg text-base sm:justify-self-start sm:px-6">
              <a href={portalPath(visit.organizationId, visit.id)}>Open video visit</a>
            </Button>
          </Card>
        ))}
      </main>
    </>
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
    <>
      <PortalHeader title="Join video visit" />
      <main className={portalMain}>
        <a className={linkStyle} href="/portal">
          My video visits
        </a>
        {room.isPending && <LoadingSkeleton label="Loading video visit" rows={4} />}
        {room.isError && <ReadError error={room.error} />}
        {visit && (
          <>
            <p className="text-muted-foreground">
              {visit.clinic} · {visit.branch} · {clinicalTime(visit.startsAt, visit.timezone)} ·{' '}
              {visit.timezone}
            </p>
            <CallPanel visit={visit} patient />
            {chatAvailable && <Chat key={visit.id} visit={visit} patient />}
          </>
        )}
      </main>
    </>
  );
}
