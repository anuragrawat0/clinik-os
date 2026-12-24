import Link from 'next/link';
import { BrandMark } from '@/components/brand';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

// The previews are drawings of the product. Every name in them is made up, and they are hidden from
// screen readers. This page makes no API call.
const visitTone = {
  done: 'bg-muted text-muted-foreground',
  active: 'bg-primary text-primary-foreground',
  arrived: 'bg-secondary text-secondary-foreground',
  booked: 'bg-info text-info-foreground',
};
const previewVisits = [
  ['col-start-2 row-start-1', 'done', 'Rohan Das', 'Completed'],
  ['col-start-2 row-start-3', 'active', 'Kavya Iyer', 'In progress'],
  ['col-start-2 row-start-5 row-end-7', 'booked', 'Imran Sheikh', 'Scheduled, first visit'],
  ['col-start-3 row-start-2', 'arrived', 'Anita Bose', 'Checked in'],
  ['col-start-3 row-start-4', 'booked', 'Dev Malhotra', 'Video visit'],
  ['col-start-4 row-start-1', 'done', 'Leela Thomas', 'Completed'],
  ['col-start-4 row-start-3 row-end-5', 'arrived', 'Farah Khan', 'Checked in'],
  ['col-start-4 row-start-6', 'booked', 'Vikram Sethi', 'Confirmed'],
] as const;
const container = 'mx-auto max-w-[1200px] px-6';
const sectionTitle =
  'm-0 text-[2rem] leading-[1.12] font-semibold tracking-[-0.02em] text-balance sm:text-[2.5rem]';
const sectionCopy = 'm-0 max-w-[46ch] text-copy';
const textLink = 'inline-flex min-h-11 items-center font-semibold underline underline-offset-4';

function CalendarPreview() {
  return (
    <section aria-hidden="true" className="overflow-hidden bg-band px-6 pt-14">
      <div className="mx-auto max-w-[1200px] overflow-hidden rounded-t-xl bg-card shadow-preview">
        <div className="min-w-[860px]">
          <div className="flex items-center justify-between gap-4 border-b border-border px-6 py-5">
            <div className="flex items-baseline gap-3.5">
              <strong className="text-xl font-semibold">Thursday, 24 December</strong>
              <span className="text-sm text-subtle-foreground max-sm:hidden">Main branch</span>
            </div>
            <span className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">
              Book appointment
            </span>
          </div>
          <div className="grid grid-cols-[76px_repeat(3,minmax(0,1fr))] text-sm">
            <div className="border-b border-border" />
            {['Dr Meera Nair', 'Dr Arjun Rao', 'Dr Sana Qureshi'].map((name) => (
              <div
                key={name}
                className="border-b border-l border-border px-4 py-3.5 font-semibold text-foreground"
              >
                {name}
              </div>
            ))}
          </div>
          <div className="relative grid grid-cols-[76px_repeat(3,minmax(0,1fr))] grid-rows-[repeat(6,62px)] text-sm leading-[1.3]">
            {[1, 2, 3, 4, 5, 6].flatMap((row) =>
              [1, 2, 3, 4].map((column) => (
                <div
                  key={`${row}:${column}`}
                  style={{ gridRow: row, gridColumn: column }}
                  className={cn('border-b border-border', column > 1 && 'border-l')}
                >
                  {column === 1 && row % 2 === 1 && (
                    <span className="block px-3.5 py-2 text-xs text-subtle-foreground">
                      {9 + (row - 1) / 2}:00
                    </span>
                  )}
                </div>
              )),
            )}
            {previewVisits.map(([place, tone, name, state]) => (
              <div
                key={name}
                className={cn('mx-2 my-1 rounded-md px-3 py-2', place, visitTone[tone])}
              >
                <strong className="font-semibold">{name}</strong>
                <br />
                {state}
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

function SlotPreview() {
  return (
    <div
      aria-hidden="true"
      className="min-w-0 flex-[1_1_440px] rounded-xl bg-panel p-4 text-sm sm:p-8"
    >
      <div className="grid gap-4 rounded-lg bg-card p-5 sm:p-6">
        <strong className="text-lg font-semibold">Dr Arjun Rao, Friday</strong>
        <div className="rounded-md bg-warning px-3.5 py-3 text-warning-foreground">
          10:30 was just taken. Choose another time.
        </div>
        <div className="grid grid-cols-3 gap-2.5 text-center font-semibold">
          <span className="rounded-md bg-muted px-1.5 py-3 text-subtle-foreground line-through">
            10:30
          </span>
          <span className="rounded-md bg-primary px-1.5 py-3 text-primary-foreground">10:45</span>
          {['11:00', '11:15', '12:00', '12:15'].map((time) => (
            <span key={time} className="rounded-md px-1.5 py-3 inset-ring inset-ring-outline">
              {time}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

function RecordPreview() {
  return (
    <div
      aria-hidden="true"
      className="min-w-0 flex-[1_1_440px] rounded-xl bg-panel p-4 text-base sm:p-8"
    >
      <div className="grid gap-3.5 rounded-lg bg-card p-5 sm:p-6">
        <div className="flex items-center justify-between gap-3">
          <strong className="text-lg font-semibold">Kavya Iyer</strong>
          <Badge tone="positive">Note signed</Badge>
        </div>
        <div className="grid grid-cols-[104px_minmax(0,1fr)] gap-x-4 gap-y-3 border-t border-border pt-4">
          {[
            ['Diagnosis', 'Seasonal allergic rhinitis'],
            ['Prescription', 'Cetirizine 10 mg, 7 days'],
            ['Lab test', 'Complete blood count, ordered'],
            ['Summary', 'Ready to share with patient'],
          ].map(([label, value]) => (
            <div key={label} className="contents">
              <span className="text-subtle-foreground">{label}</span>
              <span>{value}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function PortalPreview() {
  const row = 'flex items-center justify-between gap-3 border-t border-border py-4 last:pb-0';
  return (
    <div
      aria-hidden="true"
      className="flex max-w-[420px] min-w-0 flex-[1_1_280px] flex-col rounded-xl bg-card p-6 text-base text-foreground"
    >
      <strong className="pb-3.5 text-lg font-semibold">Hello, Dev</strong>
      {[
        ['Video visit, today 10:30', 'Dr Arjun Rao', 'Join'],
        ['Lab result shared', 'Complete blood count', 'View'],
        ['₹500 to pay', 'Consultation', 'Pay'],
      ].map(([title, detail, action]) => (
        <div key={title} className={row}>
          <span>
            {title}
            <br />
            <span className="text-sm text-subtle-foreground">{detail}</span>
          </span>
          <span
            className={cn(
              'text-sm font-semibold',
              action === 'Join'
                ? 'rounded-md bg-primary px-4 py-2.5 text-primary-foreground'
                : 'text-primary',
            )}
          >
            {action}
          </span>
        </div>
      ))}
    </div>
  );
}

export default function HomePage() {
  return (
    <div className="bg-card text-[1.0625rem] leading-[1.55] text-foreground">
      <header
        className={cn(
          container,
          'flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-5',
        )}
      >
        <Link className="flex min-h-11 items-center gap-2.5 text-xl font-bold" href="/">
          <BrandMark className="size-[30px]" />
          Clinik OS
        </Link>
        <nav
          aria-label="Main"
          className="order-3 flex w-full flex-wrap items-center gap-x-6 text-base font-medium sm:order-2 sm:ml-auto sm:w-auto sm:gap-x-7"
        >
          {[
            ['#scheduling', 'Scheduling'],
            ['#records', 'Records'],
            ['#patients', 'Patient portal'],
          ].map(([href, label]) => (
            <a
              key={href}
              className="inline-flex min-h-11 items-center text-copy hover:text-primary-hover"
              href={href}
            >
              {label}
            </a>
          ))}
        </nav>
        <Button asChild className="order-2 px-5 text-base sm:order-3 sm:ml-3">
          <Link href="/login">Sign in</Link>
        </Button>
      </header>

      <main>
        <section
          className={cn(
            container,
            'flex flex-wrap items-end justify-between gap-x-16 gap-y-8 pt-10 pb-12 sm:pt-[72px]',
          )}
        >
          <h1 className="m-0 max-w-[700px] min-w-0 flex-[1_1_300px] text-[clamp(2.5rem,5.2vw,4.25rem)] leading-[1.04] font-semibold tracking-[-0.03em] text-balance md:flex-[1_1_560px]">
            Run every branch from one calendar
          </h1>
          <div className="flex max-w-[420px] min-w-0 flex-[1_1_300px] flex-col items-start gap-[22px]">
            <p className="m-0 text-[1.1875rem] text-copy">
              Clinik OS keeps appointments, patient records and billing together, so the front desk,
              doctors and patients all see the same thing.
            </p>
            <div className="flex flex-wrap items-center gap-x-[22px] gap-y-3">
              <Button asChild className="min-h-[54px] rounded-lg px-[26px] text-[1.0625rem]">
                <Link href="/login">Sign in to your clinic</Link>
              </Button>
              <a className={cn(textLink, 'text-primary')} href="#patients">
                I&apos;m a patient
              </a>
            </div>
          </div>
        </section>

        <CalendarPreview />

        <section
          id="scheduling"
          className={cn(
            container,
            'flex flex-wrap items-center gap-x-[88px] gap-y-12 pt-20 sm:pt-28',
          )}
        >
          <div className="grid min-w-0 flex-[1_1_300px] gap-4">
            <h2 className={sectionTitle}>One slot, one patient</h2>
            <p className={sectionCopy}>
              When two people book the same time, one booking goes through and the other sees the
              next free slots. Weekly series, reschedules and email reminders are handled in the
              same place.
            </p>
          </div>
          <SlotPreview />
        </section>

        <section
          id="records"
          className={cn(
            container,
            'flex flex-wrap-reverse items-center gap-x-[88px] gap-y-12 pt-20 sm:pt-28',
          )}
        >
          <RecordPreview />
          <div className="grid min-w-0 flex-[1_1_300px] gap-4">
            <h2 className={sectionTitle}>The whole visit on one screen</h2>
            <p className={sectionCopy}>
              Doctors write the note, add a diagnosis, prescribe and order lab tests without
              changing pages. A signed note can&apos;t be edited, only amended, and owners can see
              who opened a record.
            </p>
          </div>
        </section>

        <section id="patients" className={cn(container, 'py-20 sm:py-28')}>
          <div className="flex flex-wrap items-center gap-x-[72px] gap-y-12 rounded-2xl bg-primary p-[clamp(1.75rem,5vw,4rem)] text-primary-foreground">
            <div className="grid min-w-0 flex-[1_1_260px] gap-4 md:flex-[1_1_380px]">
              <h2 className={sectionTitle}>Patients can help themselves</h2>
              <p className="m-0 max-w-[46ch] text-primary-soft">
                They book and cancel visits, join video calls, read results the clinic has shared,
                and pay bills by card.
              </p>
              <p className="m-0 mt-3 max-w-[46ch] border-t border-primary-line pt-5">
                <strong className="font-semibold">New patient?</strong> Your clinic will give you
                its own registration link or QR code.{' '}
                <Link
                  className="py-3 font-semibold underline underline-offset-4 focus-visible:outline-primary-foreground"
                  href="/login"
                >
                  Already registered? Sign in
                </Link>
              </p>
            </div>
            <PortalPreview />
          </div>
        </section>
      </main>

      <footer className="border-t border-border">
        <div
          className={cn(
            container,
            'flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-5 text-sm text-subtle-foreground',
          )}
        >
          <span>Clinik OS</span>
          <Link
            className="inline-flex min-h-11 items-center font-semibold text-primary"
            href="/login"
          >
            Sign in
          </Link>
        </div>
      </footer>
    </div>
  );
}
