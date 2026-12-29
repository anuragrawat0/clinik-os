'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CalendarDays,
  CalendarPlus,
  ChevronRight,
  ClipboardList,
  House,
  ReceiptText,
} from 'lucide-react';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { statusTone } from '@/features/appointments/appointment-ui';
import { InvoiceCard } from '@/features/billing/portal-billing';
import { Dialog, LoadError, Notice, useSingleFlightSubmit } from '@/features/m1/ui';
import { portalPath } from '@/features/telehealth/video-data';
import { apiClient } from '@/lib/api-client/client';
import { resourceData } from '@/lib/api-client/problems';
import { useMediaQuery } from '@/lib/use-media-query';
import { cn } from '@/lib/utils';
import { BookingForm } from './booking';
import {
  linkStyle,
  options,
  PortalHeader,
  portalName,
  portalMain,
  Results,
  sectionTitle,
  when,
  type Profile,
  type Schema,
} from './common';
import { Labs, Records } from './records';
import { TabPanel } from './tab-panel';

const pages = [
  ['Overview', House],
  ['Book', CalendarPlus],
  ['Appointments', CalendarDays],
  ['Records', ClipboardList],
  ['Bills', ReceiptText],
] as const;
type View = (typeof pages)[number][0];

export function Portal() {
  const [selected, select] = useState('');
  const profiles = useQuery({
    ...options,
    queryKey: ['portal', 'profiles'],
    queryFn: async ({ signal }) => {
      const result = await apiClient.GET('/api/v1/portal/profiles', { signal });
      return result.response.status === 404 ? [] : resourceData(result);
    },
  });
  const rows = profiles.error ? [] : (profiles.data ?? []);
  const active = rows.length === 1 ? rows[0] : rows.find((p) => p.patientId === selected);
  return (
    <>
      <PortalHeader
        title={active?.clinic ?? portalName}
        patientName={active?.patientName}
        signOut
        action={
          active && rows.length > 1 ? { label: 'Switch clinic', run: () => select('') } : undefined
        }
      >
        {active && !active.verified && <p>Your details will be confirmed at your first visit.</p>}
      </PortalHeader>
      {active ? (
        <Workspace key={active.patientId} profile={active} />
      ) : (
        <main className={portalMain}>
          <Results query={profiles} empty="No active profiles. Contact your clinic.">
            {(clinics) => (
              <>
                <CardTitle>Choose a clinic</CardTitle>
                {clinics.map((p) => (
                  <Button
                    tone="quiet"
                    className="min-h-14 justify-between rounded-lg px-[18px] text-left text-base"
                    key={p.patientId}
                    onClick={() => select(p.patientId)}
                  >
                    <span className="flex min-w-0 flex-1 flex-wrap justify-between gap-x-4 gap-y-0.5 wrap-anywhere">
                      <span className="min-w-0">{p.clinic}</span>
                      <span className="sr-only"> · </span>
                      <span className="min-w-0 font-normal text-muted-foreground">
                        {p.patientName}
                      </span>
                    </span>
                    <ChevronRight aria-hidden />
                  </Button>
                ))}
              </>
            )}
          </Results>
        </main>
      )}
    </>
  );
}

function Tabs({ page, show }: { page: View; show: (view: View) => void }) {
  return (
    <nav
      aria-label="Patient portal"
      className="portal-tabs border-border bg-card max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:z-30 max-md:border-t max-md:pr-[max(0.375rem,env(safe-area-inset-right))] max-md:pb-[max(0.625rem,env(safe-area-inset-bottom))] max-md:pl-[max(0.375rem,env(safe-area-inset-left))] max-md:pt-1.5 md:border-b"
    >
      <div className="mx-auto flex max-w-3xl md:gap-1 md:px-1">
        {pages.map(([label, Icon]) => (
          <button
            type="button"
            key={label}
            aria-current={page === label ? 'page' : undefined}
            className="flex min-h-14 min-w-0 flex-auto cursor-pointer flex-col items-center justify-center gap-1 border-0 bg-transparent p-0 font-sans text-[12px] leading-4 font-medium text-muted-foreground aria-[current]:font-bold aria-[current]:text-primary max-md:focus-visible:-outline-offset-2 md:flex-none md:flex-row md:gap-2 md:border-b-2 md:border-transparent md:px-3 md:pt-0.5 md:text-base md:aria-[current]:border-primary md:aria-[current]:font-semibold"
            onClick={() => show(label)}
          >
            <Icon aria-hidden className="size-[22px] shrink-0 md:size-5" strokeWidth={1.7} />
            {label}
          </button>
        ))}
      </div>
    </nav>
  );
}

function Workspace({ profile }: { profile: Profile }) {
  const [page, show] = useState<View>('Overview');
  // The tab on screen. It follows the chosen one as soon as that has loaded.
  const [shown, setShown] = useState<View>('Overview');
  const [message, setMessage] = useState('');
  // The bar is at the bottom of a phone, so it also comes last for the keyboard.
  const phone = useMediaQuery('(width < 48rem)');
  const patientId = profile.patientId;
  const tabs = (
    <Tabs
      page={page}
      show={(view) => {
        show(view);
        setMessage('');
      }}
    />
  );
  return (
    <>
      {!phone && tabs}
      <main className={cn(portalMain, 'max-md:pb-[calc(var(--tab-bar)+1.5rem)]')}>
        {message && <Notice>{message}</Notice>}
        <div aria-busy={shown !== page} className="relative min-w-0">
          {shown !== page && (
            <span role="status" className="sr-only">
              Loading
            </span>
          )}
          {(shown === page ? [page] : [shown, page]).map((view) => {
            const home = view === 'Overview';
            return (
              <TabPanel
                key={view}
                state={shown === page ? 'current' : view === page ? 'arriving' : 'leaving'}
                onReady={() => setShown(page)}
              >
                {view === 'Book' && (
                  <>
                    <CardTitle className={sectionTitle}>Book an appointment</CardTitle>
                    <BookingForm
                      profile={profile}
                      done={() => {
                        setMessage('Appointment booked.');
                        show('Appointments');
                      }}
                    />
                  </>
                )}
                {(home || view === 'Appointments') && (
                  <Appointments patientId={patientId} upcoming={home} />
                )}
                {(home || view === 'Bills') && <Bills patientId={patientId} unpaid={home} />}
                {view === 'Records' && (
                  <Records patientId={patientId} timezone={profile.timezone} />
                )}
                {(home || view === 'Records') && (
                  <Labs patientId={patientId} timezone={profile.timezone} latest={home} />
                )}
              </TabPanel>
            );
          })}
        </div>
        <a href="/portal/video-visits" className={cn(linkStyle, 'mx-1')}>
          My video visits
        </a>
      </main>
      {phone && tabs}
    </>
  );
}

const tones: Record<string, (typeof statusTone)[keyof typeof statusTone] | undefined> = statusTone;
// Full width on a phone, as wide as its label elsewhere.
const portalAction = 'min-h-12 rounded-lg text-base sm:justify-self-start sm:px-6';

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
      <CardTitle className={sectionTitle}>{unpaid ? 'Unpaid bills' : 'All bills'}</CardTitle>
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
      <CardTitle className={sectionTitle}>
        {upcoming ? 'Upcoming appointments' : 'All appointments'}
      </CardTitle>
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
    <Card className="grid gap-3 p-[18px]">
      <div className="flex items-start justify-between gap-2.5">
        <strong className="text-lg leading-6 text-balance">
          {when(row.startsAt, row.timezone)}
          <span className="block text-sm font-normal text-muted-foreground">
            <span className="sr-only"> · </span>
            {row.timezone}
          </span>
        </strong>
        <Badge tone={tones[row.status] ?? 'neutral'} className="capitalize">
          {row.status.replaceAll('_', ' ')}
        </Badge>
      </div>
      <p className="text-muted-foreground">
        {row.doctor} · {row.branch} · {row.visitMode === 'video' ? 'Video' : 'In person'}
      </p>
      {row.sessionId && (
        <Button asChild className={portalAction}>
          <a href={portalPath(row.clinicId, row.sessionId)}>Open video visit</a>
        </Button>
      )}
      {row.canCancel ? (
        <Button tone="quiet" className={portalAction} onClick={() => setOpen(true)}>
          Cancel appointment
        </Button>
      ) : (
        ['scheduled', 'confirmed'].includes(row.status) && (
          <p className="text-sm text-muted-foreground">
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
