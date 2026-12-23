'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarDays, CalendarPlus, ClipboardList, House, ReceiptText } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { InvoiceCard } from '@/features/billing/portal-billing';
import { useLogout } from '@/features/m1/session';
import { Dialog, LoadError, Notice, useSingleFlightSubmit } from '@/features/m1/ui';
import { portalPath } from '@/features/telehealth/video-data';
import { apiClient } from '@/lib/api-client/client';
import { resourceData } from '@/lib/api-client/problems';
import { BookingForm } from './booking';
import { linkStyle, options, Results, when, type Profile, type Schema } from './common';
import { Labs, Records } from './records';

const pages = [
  ['Overview', House],
  ['Book', CalendarPlus],
  ['Appointments', CalendarDays],
  ['Records', ClipboardList],
  ['Bills', ReceiptText],
] as const;
type View = (typeof pages)[number][0];

export function Portal() {
  const logout = useLogout();
  const run = useSingleFlightSubmit();
  const [selected, select] = useState('');
  const profiles = useQuery({
    ...options,
    queryKey: ['portal', 'profiles'],
    queryFn: async ({ signal }) => {
      const result = await apiClient.GET('/api/v1/portal/profiles', { signal });
      return result.response.status === 404 ? [] : resourceData(result);
    },
  });
  return (
    <main className="mx-auto grid max-w-4xl grid-cols-1 gap-5 px-4 py-6 wrap-anywhere sm:px-8">
      <header className="flex items-center justify-between gap-2">
        <h1 className="m-0 text-xl font-bold text-primary">Patient portal</h1>
        <Button
          tone="quiet"
          disabled={logout.isPending}
          onClick={() => void run(() => logout.mutateAsync())}
        >
          Sign out
        </Button>
      </header>
      {logout.error && <LoadError error={logout.error} />}
      <Results query={profiles} empty="No active profiles. Contact your clinic.">
        {(rows) => {
          const active = rows.length === 1 ? rows[0] : rows.find((p) => p.patientId === selected);
          return active ? (
            <Workspace
              key={active.patientId}
              profile={active}
              change={rows.length > 1 ? () => select('') : undefined}
            />
          ) : (
            <>
              <CardTitle>Choose a clinic</CardTitle>
              {rows.map((p) => (
                <Button tone="quiet" key={p.patientId} onClick={() => select(p.patientId)}>
                  {p.clinic}
                </Button>
              ))}
            </>
          );
        }}
      </Results>
    </main>
  );
}
function Workspace({ profile, change }: { profile: Profile; change?: () => void }) {
  const [page, show] = useState<View>('Overview');
  const [message, setMessage] = useState('');
  const home = page === 'Overview';
  const patientId = profile.patientId;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-primary p-5 text-primary-foreground">
        <div>
          <h2 className="m-0 text-2xl">{profile.clinic}</h2>
          {!profile.verified && (
            <p className="mb-0">Your details will be confirmed at your first visit.</p>
          )}
        </div>
        {change && (
          <Button tone="quiet" onClick={change}>
            Switch clinic
          </Button>
        )}
      </div>
      <nav className="flex flex-wrap gap-1" aria-label="Patient portal">
        {pages.map(([label, Icon]) => (
          <Button
            key={label}
            aria-current={page === label ? 'page' : undefined}
            tone={page === label ? 'primary' : 'quiet'}
            onClick={() => {
              show(label);
              setMessage('');
            }}
          >
            <Icon aria-hidden />
            {label}
          </Button>
        ))}
      </nav>
      {message && <Notice>{message}</Notice>}
      {page === 'Book' && (
        <>
          <CardTitle>Book an appointment</CardTitle>
          <BookingForm
            profile={profile}
            done={() => {
              setMessage('Appointment booked.');
              show('Appointments');
            }}
          />
        </>
      )}
      {(home || page === 'Appointments') && (
        <Appointments key={page} patientId={patientId} upcoming={home} />
      )}
      {(home || page === 'Bills') && <Bills patientId={patientId} unpaid={home} />}
      {page === 'Records' && <Records patientId={patientId} timezone={profile.timezone} />}
      {(home || page === 'Records') && (
        <Labs patientId={patientId} timezone={profile.timezone} latest={home} />
      )}
      <a href="/portal/video-visits" className={linkStyle}>
        My video visits
      </a>
    </>
  );
}

function Bills({ patientId, unpaid }: { patientId: string; unpaid: boolean }) {
  const query = useQuery({
    ...options,
    queryKey: ['portal', patientId, 'invoices'],
    queryFn: async ({ signal }) =>
      resourceData(
        await apiClient.GET('/api/v1/portal/profiles/{patientId}/invoices', {
          params: { path: { patientId } },
          signal,
        }),
      ),
    select: (rows) => rows.filter((row) => !unpaid || row.payable),
  });
  return (
    <>
      <CardTitle>{unpaid ? 'Unpaid bills' : 'All bills'}</CardTitle>
      <Results query={query} empty={unpaid ? 'No outstanding bills.' : 'No invoices yet.'}>
        {(rows) => rows.map((row) => <InvoiceCard key={row.id} invoice={row} />)}
      </Results>
    </>
  );
}

function Appointments({ patientId, upcoming }: { patientId: string; upcoming: boolean }) {
  const query = useQuery({
    ...options,
    queryKey: ['portal', patientId, 'appointments', upcoming],
    queryFn: async ({ signal }) =>
      resourceData(
        await apiClient.GET('/api/v1/portal/profiles/{patientId}/appointments', {
          params: { path: { patientId }, query: { upcoming } },
          signal,
        }),
      ),
  });
  return (
    <>
      <CardTitle>{upcoming ? 'Upcoming appointments' : 'All appointments'}</CardTitle>
      <Results
        query={query}
        empty={upcoming ? 'No upcoming appointments.' : 'No appointments yet.'}
      >
        {(rows) => rows.map((row) => <Appointment key={row.id} row={row} />)}
      </Results>
    </>
  );
}

function Appointment({ row }: { row: Schema['PortalAppointmentDto'] }) {
  const cache = useQueryClient();
  const run = useSingleFlightSubmit();
  const [open, setOpen] = useState(false);
  const cancel = useMutation({
    gcTime: 0,
    mutationFn: async () =>
      resourceData(
        await apiClient.POST('/api/v1/portal/appointments/{id}/cancel', {
          params: { path: { id: row.id } },
        }),
      ),
    onSuccess: async () => {
      setOpen(false);
      await cache.invalidateQueries({ queryKey: ['portal'] });
    },
  });
  return (
    <Card className="grid gap-2">
      <div className="flex flex-wrap justify-between gap-2">
        <strong>
          {when(row.startsAt, row.timezone)} · {row.timezone}
        </strong>
        <span className="rounded-md bg-secondary px-2 py-1 text-sm font-semibold text-secondary-foreground capitalize">
          {row.status.replaceAll('_', ' ')}
        </span>
      </div>
      <p className="m-0">
        {row.doctor} · {row.branch} · {row.visitMode === 'video' ? 'Video' : 'In person'}
      </p>
      {row.sessionId && (
        <a className={linkStyle} href={portalPath(row.clinicId, row.sessionId)}>
          Open video visit
        </a>
      )}
      {row.canCancel ? (
        <Button tone="quiet" className="justify-self-start" onClick={() => setOpen(true)}>
          Cancel appointment
        </Button>
      ) : (
        ['scheduled', 'confirmed'].includes(row.status) && (
          <p className="m-0 text-sm">
            Contact the clinic to cancel within 24 hours of your appointment.
          </p>
        )
      )}
      {open && (
        <Dialog
          title="Cancel appointment?"
          onClose={() => setOpen(false)}
          busy={cancel.isPending}
          confirmation={{
            message: 'This releases your appointment time.',
            cancel: 'Keep appointment',
            action: (
              <Button
                tone="destructive"
                disabled={cancel.isPending}
                onClick={() => void run(() => cancel.mutateAsync())}
              >
                Yes, cancel
              </Button>
            ),
          }}
        >
          {cancel.error && <LoadError error={cancel.error} />}
        </Dialog>
      )}
    </Card>
  );
}
