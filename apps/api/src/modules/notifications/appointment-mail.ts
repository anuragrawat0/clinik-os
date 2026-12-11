import { DateTime } from 'luxon';

export interface AppointmentMailOccurrence {
  startsAt: Date;
  branchName: string;
  doctorName: string;
  timezone: string;
}

function rescheduleDisplay({ date, time }: { date: string; time: string }, zone: string) {
  const locale = 'en-US';
  const wall = DateTime.fromFormat(`${date} ${time}`, 'yyyy-LL-dd h:mm a', { zone, locale });
  // Available slots use the earlier instant when a local time occurs twice.
  const [earlier] = wall.getPossibleOffsets().sort((a, b) => a.toMillis() - b.toMillis());
  const day = DateTime.fromISO(date, { zone: 'UTC', locale }).toFormat('ccc, LLL d, yyyy');
  return `${day} at ${time} ${(earlier ?? wall).toFormat('ZZZZZ')}`;
}

export function appointmentMail(
  template: string,
  series: boolean,
  [first, ...remaining]: AppointmentMailOccurrence[],
  rescheduledTime?: { date: string; time: string },
) {
  if (!first) return undefined;
  const subjects: ReadonlyMap<string, string> = new Map([
    ['appointment.confirmation', 'Appointment booked'],
    ['appointment.series_confirmation', 'Appointment series booked'],
    ['appointment.reminder_24h', 'Appointment reminder'],
    ['appointment.rescheduled', 'Appointment rescheduled'],
    ['appointment.cancellation', series ? 'Appointment series cancelled' : 'Appointment cancelled'],
  ]);
  const subject = subjects.get(template);
  if (!subject) return undefined;
  const times = rescheduledTime
    ? [rescheduleDisplay(rescheduledTime, first.timezone)]
    : [first, ...remaining].map(({ startsAt, timezone }) =>
        DateTime.fromJSDate(startsAt, { zone: timezone })
          .setLocale('en-US')
          .toFormat("ccc, LLL d, yyyy 'at' h:mm a ZZZZZ"),
      );
  return {
    subject,
    text: [subject, first.branchName, first.doctorName, '', ...times, ''].join('\n'),
  };
}
