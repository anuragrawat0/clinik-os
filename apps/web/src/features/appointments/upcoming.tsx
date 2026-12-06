'use client';

import { useState } from 'react';
import { Card, CardTitle } from '@/components/ui/card';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { branchDate, clockFormatter } from '@/features/doctors/availability-time';
import { ReadError } from '@/features/m1/ui';
import { displayDay, statusLabel, useAppointments } from './appointment-data';

export function UpcomingAppointments({ orgId, patientId }: { orgId: string; patientId: string }) {
  const [range] = useState(() => {
    const now = new Date();
    return { from: now.toISOString(), to: new Date(now.getTime() + 31 * 86_400_000).toISOString() };
  });
  const query = useAppointments(orgId, { ...range, patientId });
  const upcoming = query.data?.filter(
    ({ startsAt, status }) =>
      startsAt >= range.from &&
      status !== 'cancelled' &&
      status !== 'no_show' &&
      status !== 'completed',
  );
  const zones = new Set(upcoming?.map(({ timezone }) => timezone));
  return (
    <Card className="mb-4" aria-label="Upcoming appointments">
      <CardTitle>Upcoming appointments</CardTitle>
      {query.isPending && <LoadingSkeleton label="Loading upcoming appointments" />}
      {query.isError && <ReadError error={query.error} />}
      {upcoming?.length === 0 && (
        <p className="mt-2 text-sm text-muted-foreground">No appointments in the next 31 days.</p>
      )}
      {upcoming &&
        [...zones].map((timezone) => {
          const clock = clockFormatter(timezone);
          return (
            <section key={timezone} className="mt-3" aria-label={timezone}>
              <p className="text-sm text-muted-foreground">{timezone}</p>
              <ul className="grid gap-2">
                {upcoming
                  .filter((item) => item.timezone === timezone)
                  .map((item) => (
                    <li key={item.id} className="border-b border-border py-2 last:border-0">
                      <strong>
                        {displayDay(branchDate(new Date(item.startsAt), timezone))} ·{' '}
                        {clock(new Date(item.startsAt))}
                      </strong>
                      <p className="text-sm">
                        {item.doctorName} · {item.branchName} · {statusLabel[item.status]}
                      </p>
                    </li>
                  ))}
              </ul>
            </section>
          );
        })}
    </Card>
  );
}
