'use client';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DialogClose } from '@/components/ui/dialog';
import { Select } from '@/components/ui/select';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { newIdempotencyKey } from '@/features/billing/billing-data';
import { Dialog, LoadError, ReadError, useSingleFlightSubmit } from '@/features/m1/ui';
import { apiClient } from '@/lib/api-client/client';
import { isProblem, resourceData } from '@/lib/api-client/problems';
import { useReportLoad } from './tab-panel';
import { options, Results, useDirectory, when, type Profile, type Schema } from './common';

type Booking = Schema['PortalBookingDto'];
type Mode = Booking['visitMode'];
export function BookingForm({ profile, done }: { profile: Profile; done: () => void }) {
  const directory = useDirectory(profile.slug);
  const [branchId, branch] = useState('');
  const [doctorId, doctor] = useState('');
  const [visitMode, mode] = useState<Mode | ''>('');
  const [selected, select] = useState('');
  const [lost, setLost] = useState<string[]>([]);
  const slotKey = (time: string) => [branchId, doctorId, time].join('/');
  const [today] = useState(() => new Date().toISOString());
  const [from, setFrom] = useState(today);
  const to = new Date(Date.parse(from) + 7 * 86400000).toISOString();
  const location = directory.data?.branches.find((b) => b.id === branchId);
  const provider = location?.doctors.find((d) => d.id === doctorId);
  const slots = useQuery({
    ...options,
    enabled: !!(provider && visitMode),
    queryKey: ['portal', profile.patientId, 'slots', branchId, doctorId, visitMode, from],
    queryFn: async ({ signal }) =>
      resourceData(
        await apiClient.GET('/api/v1/portal/orgs/{slug}/branches/{branchId}/slots', {
          params: {
            path: { slug: profile.slug, branchId },
            query: { doctorId, mode: visitMode || undefined, from, to },
          },
          signal,
        }),
      ).items,
  });
  useReportLoad(directory);
  const available = slots.data?.filter((slot) => !lost.includes(slotKey(slot.startsAt)));
  if (directory.isPending) return <LoadingSkeleton label="Loading doctors" rows={3} />;
  if (directory.error) return <ReadError error={directory.error} />;
  if (!directory.data?.branches.length)
    return <p className="text-muted-foreground">No branches available.</p>;
  return (
    <Card className="grid gap-5 p-[18px]">
      <label className="grid gap-1.5 font-semibold">
        Branch
        <Select
          value={branchId}
          onChange={(e) => {
            branch(e.target.value);
            doctor('');
            mode('');
          }}
        >
          <option value="">Choose a branch</option>
          {directory.data.branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </Select>
      </label>
      {location &&
        (location.doctors.length ? (
          <label className="grid gap-1.5 font-semibold">
            Doctor
            <Select
              value={doctorId}
              onChange={(e) => {
                doctor(e.target.value);
                mode('');
              }}
            >
              <option value="">Choose a doctor</option>
              {location.doctors.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                  {d.specialty ? ' · ' + d.specialty : ''}
                </option>
              ))}
            </Select>
          </label>
        ) : (
          <p className="text-muted-foreground">No doctors available at this branch.</p>
        ))}
      {provider && (
        <label className="grid gap-1.5 font-semibold">
          Visit mode
          <Select value={visitMode} onChange={(e) => mode(e.target.value as Mode)}>
            <option value="">Choose a visit mode</option>
            <option value="in_person">In person</option>
            <option value="video">Video</option>
          </Select>
        </label>
      )}
      {visitMode && location && provider && (
        <>
          <h3 className="border-t border-border pt-5">Available times · {location.timezone}</h3>
          <div className="flex flex-wrap justify-between gap-2">
            <Button
              tone="quiet"
              disabled={from === today}
              onClick={() => setFrom(new Date(Date.parse(from) - 7 * 86400000).toISOString())}
            >
              Previous week
            </Button>
            <Button tone="quiet" onClick={() => setFrom(to)}>
              Next week
            </Button>
          </div>
          <Results
            query={{ ...slots, data: available }}
            empty="No available times this week."
            scope={[profile.patientId, branchId, doctorId].join('/')}
          >
            {(rows) => (
              <div className="grid gap-2 sm:grid-cols-2">
                {rows.map((slot) => (
                  <Button
                    tone="quiet"
                    className="min-h-12 text-base"
                    key={slot.startsAt}
                    onClick={() => select(slot.startsAt)}
                  >
                    {when(slot.startsAt, location.timezone)}
                  </Button>
                ))}
              </div>
            )}
          </Results>
          {selected && (
            <Confirm
              profile={profile}
              body={{ branchId, doctorId, visitMode, startsAt: selected }}
              summary={[
                provider.name,
                location.name,
                visitMode === 'video' ? 'Video' : 'In person',
                when(selected, location.timezone),
                location.timezone,
              ].join(' · ')}
              done={() => {
                select('');
                done();
              }}
              close={(taken) => {
                if (taken) {
                  setLost((current) => [...current, slotKey(selected)]);
                  void slots.refetch();
                }
                select('');
              }}
            />
          )}
        </>
      )}
    </Card>
  );
}

function Confirm({
  profile,
  body,
  summary,
  close,
  done,
}: {
  profile: Profile;
  body: Booking;
  summary: string;
  close: (taken: boolean) => void;
  done: () => void;
}) {
  const [key] = useState(newIdempotencyKey);
  const run = useSingleFlightSubmit();
  const book = useMutation({
    gcTime: 0,
    mutationFn: async () =>
      resourceData(
        await apiClient.POST('/api/v1/portal/profiles/{patientId}/appointments', {
          params: { path: { patientId: profile.patientId }, header: { 'Idempotency-Key': key } },
          body,
        }),
      ),
    onSuccess: done,
  });
  return (
    <Dialog
      title="Confirm appointment"
      onClose={() => close(isProblem(book.error, 'SLOT_TAKEN'))}
      busy={book.isPending}
    >
      <p className="rounded-lg bg-panel p-4 text-base wrap-anywhere">{summary}</p>
      {book.error && <LoadError error={book.error} />}
      <div className="grid gap-2 sm:grid-cols-2">
        <DialogClose asChild>
          <Button
            type="button"
            tone="quiet"
            className="min-h-12 rounded-lg text-base"
            disabled={book.isPending}
          >
            Cancel
          </Button>
        </DialogClose>
        <Button
          type="button"
          className="min-h-12 rounded-lg text-base max-sm:-order-1"
          disabled={book.isPending}
          onClick={() => void run(() => book.mutateAsync())}
        >
          Confirm booking
        </Button>
      </div>
    </Dialog>
  );
}
