import { DateTime } from 'luxon';

export interface AppointmentMailOccurrence {
  startsAt: Date;
  branchName: string;
  doctorName: string;
  timezone: string;
}

export function appointmentMail(
  template: string,
  series: boolean,
  [first, ...remaining]: AppointmentMailOccurrence[],
) {
  if (!first) return undefined;
  const subjects: ReadonlyMap<string, string> = new Map([
    ['appointment.confirmation', 'Appointment booked'],
    ['appointment.series_confirmation', 'Appointment series booked'],
    ['appointment.reminder_24h', 'Appointment reminder'],
    ['appointment.cancellation', series ? 'Appointment series cancelled' : 'Appointment cancelled'],
  ]);
  const subject = subjects.get(template);
  if (!subject) return undefined;
  const times = [first, ...remaining].map(({ startsAt, timezone }) =>
    DateTime.fromJSDate(startsAt, { zone: timezone })
      .setLocale('en-US')
      .toFormat("ccc, LLL d, yyyy 'at' h:mm a ZZZZZ"),
  );
  return {
    subject,
    text: [subject, first.branchName, first.doctorName, '', ...times, ''].join('\n'),
  };
}
