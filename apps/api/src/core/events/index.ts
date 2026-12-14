import type { StaffRole } from '@clinik/shared';
import { Global, Injectable, Module } from '@nestjs/common';
import type { TenantTransaction } from '../db/transaction-context';

export interface StaffRoleAssignment {
  role: StaffRole;
  branchId: string | null;
}

interface AppointmentEvent {
  orgId: string;
  appointmentId: string;
  version: number;
  now: Date;
}

interface AppointmentClosedEvent extends AppointmentEvent {
  visitMode: 'video' | 'in_person';
}

export interface DomainEvents {
  'staff.role_changed': {
    orgId: string;
    userId: string;
    before: readonly StaffRoleAssignment[];
    after: readonly StaffRoleAssignment[];
  };
  'patient.inactivated': { orgId: string; patientId: string };
  'appointment.booked': AppointmentEvent & {
    series?: { id: string; confirmationStarts?: readonly Date[] };
  };
  'appointment.rescheduled': AppointmentEvent & {
    previousVersion: number;
    previousVisitMode: 'video' | 'in_person';
  };
  'appointment.completed': AppointmentClosedEvent;
  'appointment.no_show': AppointmentClosedEvent;
  'lab.results_released': { orgId: string; patientId: string; observationId: string };
  'appointment.cancelled': AppointmentClosedEvent & {
    seriesCancellation?: { id: string; appointmentIds?: string[] };
  };
}

export interface EventContext {
  tx: TenantTransaction;
  actorUserId: string;
  afterCommit?: (callback: () => Promise<void>) => void;
  requestId?: string | null;
  ip?: string | null;
  userAgent?: string | null;
}

type Handler<K extends keyof DomainEvents> = (
  event: DomainEvents[K],
  context: EventContext,
) => Promise<void> | void;

@Injectable()
export class DomainEventBus {
  private readonly handlers: { [K in keyof DomainEvents]: Set<Handler<K>> } = {
    'staff.role_changed': new Set(),
    'patient.inactivated': new Set(),
    'appointment.booked': new Set(),
    'appointment.rescheduled': new Set(),
    'appointment.completed': new Set(),
    'appointment.no_show': new Set(),
    'lab.results_released': new Set(),
    'appointment.cancelled': new Set(),
  };

  subscribe<K extends keyof DomainEvents>(type: K, handler: Handler<K>): void {
    this.handlers[type].add(handler);
  }

  /** Await handlers in registration order, within the caller's transaction. */
  async emit<K extends keyof DomainEvents>(
    type: K,
    event: DomainEvents[K],
    context: EventContext,
  ): Promise<void> {
    for (const handler of this.handlers[type]) await handler(event, context);
  }
}

@Global()
@Module({ providers: [DomainEventBus], exports: [DomainEventBus] })
export class EventsModule {}
