'use client';

import type { UseQueryResult } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Card, CardTitle } from '@/components/ui/card';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { clockFormatter } from '@/features/doctors/availability-time';
import { ReadError } from '@/features/m1/ui';
import { useMediaQuery } from '@/lib/use-media-query';
import { cn } from '@/lib/utils';
import {
  branchDay,
  calendarToday,
  displayLongDay,
  useAppointmentDays,
  type Appointment,
} from './appointment-data';
import { AppointmentStatusBadge } from './appointment-ui';
import {
  countDays,
  dayLoad,
  hasUnknownMode,
  monthOf,
  nextVisits,
  visitsByDay,
  weekdayIndex,
  type DayCount,
  type Load,
} from './dashboard-data';

type Visits = UseQueryResult<Appointment[]>;
const dayName = new Intl.DateTimeFormat('en', { weekday: 'long', timeZone: 'UTC' });
const monthName = new Intl.DateTimeFormat('en', { month: 'long', timeZone: 'UTC' });
const utcDate = (date: string) => new Date(`${date}T00:00:00Z`);
const visitCount = (total: number) => `${total} ${total === 1 ? 'visit' : 'visits'}`;

function Section({
  query,
  loading,
  rows,
  children,
}: {
  query: Visits;
  loading: string;
  rows?: number;
  children: (items: Appointment[]) => ReactNode;
}) {
  if (query.data)
    return (
      <>
        {query.isError && <ReadError error={query.error} />}
        {children(query.data)}
      </>
    );
  if (query.isError) return <ReadError error={query.error} />;
  return <LoadingSkeleton label={loading} rows={rows} />;
}

function Tiles({ visits, showModes }: { visits: Appointment[]; showModes: boolean }) {
  const tiles = [
    ['Visits today', visits.length],
    ['Waiting to be seen', visits.filter(({ status }) => status === 'checked_in').length],
    ['Completed', visits.filter(({ status }) => status === 'completed').length],
    ...(showModes
      ? [['Video visits', visits.filter(({ visitMode }) => visitMode === 'video').length] as const]
      : []),
  ] as const;
  return (
    <dl className="m-0 grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fit,minmax(180px,1fr))] sm:gap-4">
      {tiles.map(([label, value], index) => (
        <div
          key={label}
          className={cn(
            'grid content-between gap-4 rounded-xl px-4 py-4 sm:gap-[22px] sm:px-[22px] sm:py-5',
            index === 0 ? 'bg-primary text-primary-foreground' : 'bg-card',
          )}
        >
          <dt className={index === 0 ? 'text-primary-soft' : 'text-muted-foreground'}>{label}</dt>
          <dd className="m-0 text-4xl leading-[1.1] font-semibold tracking-[-0.02em] sm:text-[2.75rem]">
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Swatch({ className, children }: { className: string; children: ReactNode }) {
  return (
    <span className="flex items-center gap-2">
      <i aria-hidden="true" className={cn('size-[11px] rounded-[3px]', className)} />
      {children}
    </span>
  );
}

function WeekChart({
  days,
  today,
  showModes,
}: {
  days: DayCount[];
  today: string;
  showModes: boolean;
}) {
  const busiest = Math.max(...days.map(({ total }) => total));
  const height = (value: number) => ({ height: `${(value / busiest) * 10.5}rem` });
  const describe = ({ total, inPerson, video }: DayCount) =>
    visitCount(total) + (showModes ? `, ${inPerson} in person, ${video} video` : '');
  if (!busiest) return <p className="m-0 text-muted-foreground">No visits this week.</p>;
  return (
    <div className="relative">
      <div aria-hidden="true" className="grid h-[236px] grid-cols-7 items-end gap-1.5 sm:gap-3">
        {days.map((day) => (
          <div
            key={day.date}
            title={`${displayLongDay(day.date)}: ${describe(day)}`}
            className="grid h-full content-end justify-items-center gap-1.5"
          >
            <span className="font-semibold">{day.total}</span>
            <div className="grid w-full max-w-[62px] gap-[3px]">
              {showModes ? (
                <>
                  {day.video > 0 && (
                    <div className="rounded-sm bg-chart-video" style={height(day.video)} />
                  )}
                  {day.inPerson > 0 && (
                    <div className="rounded-sm bg-chart-in-person" style={height(day.inPerson)} />
                  )}
                </>
              ) : (
                day.total > 0 && (
                  <div className="rounded-sm bg-chart-in-person" style={height(day.total)} />
                )
              )}
            </div>
            <span className={day.date === today ? 'font-bold' : 'text-subtle-foreground'}>
              {dayName.format(utcDate(day.date)).slice(0, 3)}
            </span>
          </div>
        ))}
      </div>
      {/* A table ignores the one-pixel width, so the wrapper carries it. */}
      <div className="sr-only">
        <table>
          <caption>Visits this week</caption>
          <thead>
            <tr>
              <th scope="col">Day</th>
              <th scope="col">Visits</th>
              {showModes && <th scope="col">In person</th>}
              {showModes && <th scope="col">Video</th>}
            </tr>
          </thead>
          <tbody>
            {days.map((day) => (
              <tr key={day.date}>
                <th scope="row">{displayLongDay(day.date)}</th>
                <td>{day.total}</td>
                {showModes && <td>{day.inPerson}</td>}
                {showModes && <td>{day.video}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const loads = {
  quiet: { label: 'Quiet', dots: 1, className: 'bg-load-quiet' },
  steady: { label: 'Steady', dots: 2, className: 'bg-load-steady' },
  busy: { label: 'Busy', dots: 3, className: 'bg-load-busy' },
} as const satisfies Record<Load, { label: string; dots: number; className: string }>;

/** One to three dots, so the level doesn't depend on colour. */
function LoadDots({ load }: { load: Load | null }) {
  return (
    <span aria-hidden="true" className="flex h-[3px] justify-center gap-[3px]">
      {Array.from({ length: load ? loads[load].dots : 0 }, (_, index) => (
        <i key={index} className="size-[3px] rounded-full bg-current" />
      ))}
    </span>
  );
}

function MonthCalendar({ days, today }: { days: DayCount[]; today: string }) {
  const busiest = Math.max(...days.map(({ total }) => total));
  const cells = [...Array<null>(weekdayIndex(days[0].date)).fill(null), ...days];
  const weeks = Array.from({ length: Math.ceil(cells.length / 7) }, (_, week) =>
    Array.from({ length: 7 }, (_, day) => cells[week * 7 + day] ?? null),
  );
  const month = monthName.format(utcDate(days[0].date));
  return (
    <>
      <table className="-m-1.5 w-[calc(100%+0.75rem)] table-fixed border-separate border-spacing-1.5 text-center text-xs">
        <caption className="sr-only">Visits per day in {month}</caption>
        <thead>
          <tr>
            {Array.from({ length: 7 }, (_, index) => {
              // 1 January 2024 was a Monday.
              const name = dayName.format(utcDate(branchDay('2024-01-01', index)));
              return (
                <th key={name} scope="col" className="p-0 font-normal text-subtle-foreground">
                  <span aria-hidden="true">{name[0]}</span>
                  <span className="sr-only">{name}</span>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week, index) => (
            <tr key={index}>
              {week.map((day, weekday) => {
                if (!day) return <td key={weekday} className="p-0" />;
                const load = dayLoad(day.total, busiest);
                const isToday = day.date === today;
                return (
                  <td
                    key={weekday}
                    aria-current={isToday ? 'date' : undefined}
                    title={visitCount(day.total)}
                    className={cn(
                      'relative h-9 rounded-md p-0 font-medium',
                      load && loads[load].className,
                      isToday && 'bg-foreground font-bold text-card',
                    )}
                  >
                    <span aria-hidden="true" className="grid justify-items-center gap-0.5">
                      <span className="leading-4">{Number(day.date.slice(8))}</span>
                      <LoadDots load={load} />
                    </span>
                    <span className="sr-only">
                      {Number(day.date.slice(8))} {month}, {visitCount(day.total)}
                      {load && `, ${loads[load].label}`}
                    </span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {busiest ? (
        <ul
          aria-label="Shading"
          className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1.5 p-0 text-xs text-muted-foreground"
        >
          {(['quiet', 'steady', 'busy'] as const).map((load) => (
            <li key={load} className="flex items-center gap-[7px]">
              <span
                aria-hidden="true"
                className={cn(
                  'grid h-4 w-5 place-items-center rounded-sm text-foreground',
                  loads[load].className,
                )}
              >
                <LoadDots load={load} />
              </span>
              {loads[load].label}
            </li>
          ))}
        </ul>
      ) : (
        <p className="m-0 text-muted-foreground">No visits this month.</p>
      )}
    </>
  );
}

function NextVisits({ visits, timezone }: { visits: Appointment[]; timezone: string }) {
  const clock = clockFormatter(timezone);
  if (!visits.length) return <p className="m-0 text-muted-foreground">No more visits today.</p>;
  return (
    <ul className="m-0 grid list-none p-0">
      {visits.map((visit) => (
        <li
          key={visit.id}
          className="grid grid-cols-[4.5rem_minmax(0,1fr)_auto] items-center gap-3 border-b border-border py-[11px] last:border-b-0 last:pb-0"
        >
          <span className="font-semibold">{clock(new Date(visit.startsAt))}</span>
          <span className="min-w-0 wrap-anywhere">
            {visit.patientName}
            <span className="block text-xs text-subtle-foreground">
              {visit.doctorName}
              {visit.visitMode === 'video' && ', video'}
            </span>
          </span>
          <AppointmentStatusBadge status={visit.status} />
        </li>
      ))}
    </ul>
  );
}

const panel =
  'grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4 rounded-xl bg-card p-4 sm:p-[22px]';

/** All dates and counts use the branch time zone, never the browser's (D71). */
export function AppointmentSummary({
  orgId,
  branchId,
  timezone,
  now,
  children,
}: {
  orgId: string;
  branchId: string;
  timezone: string;
  now: Date;
  children?: ReactNode;
}) {
  const today = calendarToday(timezone, now);
  const { first, days } = monthOf(today);
  const monday = branchDay(today, -weekdayIndex(today));
  const weekInMonth = monday >= first && branchDay(monday, 6) <= branchDay(first, days - 1);
  const period = { branchId, timezone };
  const month = useAppointmentDays(orgId, { ...period, date: first, days });
  const separateWeek = useAppointmentDays(
    orgId,
    { ...period, date: monday, days: 7 },
    !weekInMonth,
  );
  const week = weekInMonth ? month : separateWeek;
  const showModes = ![month.data, week.data].some((items) => items && hasUnknownMode(items));
  // Phones read the next visits straight after the numbers. The order changes in the document, not
  // only on screen, so the keyboard and screen readers follow it too.
  const phone = useMediaQuery('(width < 48rem)');

  const tiles = (
    <section aria-label="Today at a glance">
      <Section query={month} loading="Loading today’s visits" rows={2}>
        {(items) => (
          <Tiles visits={visitsByDay(items, timezone).get(today) ?? []} showModes={showModes} />
        )}
      </Section>
    </section>
  );
  const weekCard = (
    <Card aria-label="Visits this week" className="grid content-start gap-[18px]">
      <div className="flex flex-wrap items-baseline justify-between gap-x-5 gap-y-2">
        <CardTitle>Visits this week</CardTitle>
        {showModes && !!week.data && (
          <div className="flex gap-[18px] text-muted-foreground">
            <Swatch className="bg-chart-in-person">In person</Swatch>
            <Swatch className="bg-chart-video">Video</Swatch>
          </div>
        )}
      </div>
      <Section query={week} loading="Loading this week’s visits" rows={4}>
        {(items) => (
          <WeekChart
            days={countDays(items, timezone, monday, 7)}
            today={today}
            showModes={showModes}
          />
        )}
      </Section>
    </Card>
  );
  const monthSection = (
    <section aria-label="Visits this month" className="grid gap-4">
      <CardTitle>{monthName.format(utcDate(first))}</CardTitle>
      <Section query={month} loading="Loading this month’s visits" rows={4}>
        {(items) => <MonthCalendar days={countDays(items, timezone, first, days)} today={today} />}
      </Section>
    </section>
  );
  const nextSection = (
    <section
      aria-label="Next visits"
      className={cn('grid gap-2', !phone && 'mt-2.5 border-t border-border pt-5')}
    >
      <CardTitle>Next visits</CardTitle>
      <Section query={month} loading="Loading the next visits">
        {(items) => (
          <NextVisits
            visits={nextVisits(visitsByDay(items, timezone).get(today) ?? [], now)}
            timezone={timezone}
          />
        )}
      </Section>
    </section>
  );

  if (phone)
    return (
      <>
        {tiles}
        <div className={panel}>{nextSection}</div>
        {weekCard}
        {children}
        <div className={panel}>{monthSection}</div>
      </>
    );
  return (
    <>
      {tiles}
      <div className="grid grid-cols-[minmax(0,1fr)] items-stretch gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(320px,1fr)]">
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[auto_1fr] gap-4">
          {weekCard}
          {children}
        </div>
        <div className={panel}>
          {monthSection}
          {nextSection}
        </div>
      </div>
    </>
  );
}
