import { expect, it } from 'vitest';
import { appointmentMail } from '../../src/modules/notifications/appointment-mail';

it.each([
  ['2026-03-02', 'Mon, Mar 2, 2026', 'Eastern Standard Time'],
  ['2026-03-09', 'Mon, Mar 9, 2026', 'Eastern Daylight Time'],
])('renders the zone for the recorded reschedule on %s', (date, day, zone) => {
  expect(
    appointmentMail(
      'appointment.rescheduled',
      false,
      [
        {
          startsAt: new Date('2026-07-01T13:00:00Z'),
          timezone: 'America/New_York',
          branchName: 'Fixture branch',
          doctorName: 'Fixture doctor',
        },
      ],
      { date, time: '2:30 PM' },
    ),
  ).toEqual({
    subject: 'Appointment rescheduled',
    text: `Appointment rescheduled\nFixture branch\nFixture doctor\n\n${day} at 2:30 PM ${zone}\n`,
  });
});
