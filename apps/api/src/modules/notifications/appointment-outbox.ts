import { Inject, Injectable, Module, type OnModuleInit } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import { DateTime } from 'luxon';
import { branches } from '../../core/db/schema/m1a';
import { doctors, patients } from '../../core/db/schema/m2a';
import { appointments, notifications } from '../../core/db/schema/m2c';
import { DomainEventBus, type DomainEvents, type EventContext } from '../../core/events';

type AppointmentEvent = DomainEvents['appointment.booked'];
type Notice = 'confirmation' | 'reminder_24h' | 'cancellation' | 'rescheduled';

function reminderKey(id: string, version: number) {
  return `reminder24h:${id}:${version}`;
}

function occurrenceDisplay(startsAt: Date, timezone: string) {
  const localStart = DateTime.fromJSDate(startsAt, { zone: timezone });
  return {
    date: localStart.toFormat('yyyy-LL-dd'),
    time: localStart.toFormat('h:mm a', { locale: 'en-US' }),
  };
}

@Injectable()
class AppointmentOutbox implements OnModuleInit {
  constructor(@Inject(DomainEventBus) private readonly events: DomainEventBus) {}

  onModuleInit() {
    this.events.subscribe('patient.inactivated', ({ orgId, patientId }, { tx }) =>
      this.cancelPatientReminders(tx, orgId, patientId),
    );
    this.events.subscribe('appointment.booked', (event, { tx }) =>
      this.enqueue(event, tx, event.series ? ['reminder_24h'] : ['confirmation', 'reminder_24h']),
    );
    this.events.subscribe('appointment.rescheduled', async (event, { tx }) => {
      await this.cancelReminder(event, tx, event.previousVersion);
      await this.enqueue(event, tx, ['rescheduled', 'reminder_24h']);
    });
    this.events.subscribe('appointment.cancelled', async (event, { tx }) => {
      await this.cancelReminder(event, tx, event.version);
      if (!event.seriesCancellation || event.seriesCancellation.appointmentIds)
        await this.enqueue(event, tx, ['cancellation'], event.seriesCancellation);
    });
  }

  private async cancelPatientReminders(tx: EventContext['tx'], orgId: string, patientId: string) {
    const patientAppointments = tx
      .select({ id: appointments.id })
      .from(appointments)
      .where(and(eq(appointments.organizationId, orgId), eq(appointments.patientId, patientId)));
    await tx
      .update(notifications)
      .set({ status: 'cancelled', lastError: 'PATIENT_INACTIVE', sentAt: null })
      .where(
        and(
          eq(notifications.organizationId, orgId),
          eq(notifications.template, 'appointment.reminder_24h'),
          eq(notifications.relatedType, 'appointment'),
          inArray(notifications.status, ['pending', 'sending']),
          inArray(notifications.relatedId, patientAppointments),
        ),
      );
  }

  private async cancelReminder(event: AppointmentEvent, tx: EventContext['tx'], version: number) {
    await tx
      .update(notifications)
      .set({ status: 'cancelled', sentAt: null })
      .where(
        and(
          eq(notifications.organizationId, event.orgId),
          eq(notifications.dedupeKey, reminderKey(event.appointmentId, version)),
          inArray(notifications.status, ['pending', 'sending']),
        ),
      );
  }

  private async enqueue(
    event: AppointmentEvent,
    tx: EventContext['tx'],
    notices: Notice[],
    seriesCancellation?: DomainEvents['appointment.cancelled']['seriesCancellation'],
  ) {
    const { orgId, appointmentId, version, now, series } = event;
    const [appointment] = await tx
      .select({
        patientId: appointments.patientId,
        doctorId: appointments.doctorId,
        branchId: appointments.branchId,
        startsAt: appointments.startsAt,
        email: patients.email,
        timezone: branches.timezone,
        branchName: branches.name,
        doctorName: doctors.displayName,
      })
      .from(appointments)
      .innerJoin(
        patients,
        and(eq(patients.organizationId, orgId), eq(patients.id, appointments.patientId)),
      )
      .innerJoin(
        doctors,
        and(eq(doctors.organizationId, orgId), eq(doctors.id, appointments.doctorId)),
      )
      .innerJoin(
        branches,
        and(eq(branches.organizationId, orgId), eq(branches.id, appointments.branchId)),
      )
      .where(and(eq(appointments.organizationId, orgId), eq(appointments.id, appointmentId)));
    if (!appointment?.email) return;
    const recipientEmail = appointment.email;
    const payload = {
      appointmentId,
      patientId: appointment.patientId,
      doctorId: appointment.doctorId,
      branchId: appointment.branchId,
      ...occurrenceDisplay(appointment.startsAt, appointment.timezone),
      branchName: appointment.branchName,
      doctorName: appointment.doctorName,
    };
    const reminderAt = new Date(appointment.startsAt.getTime() - 86_400_000);
    const rows: (typeof notifications.$inferInsert)[] = notices
      .filter((notice) => notice !== 'reminder_24h' || reminderAt > now)
      .map((notice) =>
        seriesCancellation
          ? {
              organizationId: orgId,
              recipientEmail,
              template: 'appointment.cancellation',
              payload: {
                seriesId: seriesCancellation.id,
                appointmentIds: seriesCancellation.appointmentIds!,
              },
              relatedType: 'appointment_series',
              relatedId: seriesCancellation.id,
              dedupeKey: `series_cancellation:${seriesCancellation.id}`,
              scheduledFor: now,
            }
          : {
              organizationId: orgId,
              recipientEmail,
              template: `appointment.${notice}`,
              payload,
              relatedType: 'appointment',
              relatedId: appointmentId,
              dedupeKey:
                notice === 'reminder_24h'
                  ? reminderKey(appointmentId, version)
                  : `${notice}:${appointmentId}:${version}`,
              scheduledFor: notice === 'reminder_24h' ? reminderAt : now,
            },
      );
    if (series?.confirmationStarts) {
      rows.push({
        organizationId: orgId,
        recipientEmail,
        template: 'appointment.series_confirmation',
        payload: {
          seriesId: series.id,
          occurrences: series.confirmationStarts.map((startsAt) =>
            occurrenceDisplay(startsAt, appointment.timezone),
          ),
          branchName: appointment.branchName,
          doctorName: appointment.doctorName,
        },
        relatedType: 'appointment_series',
        relatedId: series.id,
        dedupeKey: `series_confirmation:${series.id}`,
        scheduledFor: now,
      });
    }
    if (rows.length) await tx.insert(notifications).values(rows);
  }
}

@Module({ providers: [AppointmentOutbox] })
export class AppointmentOutboxModule {}
