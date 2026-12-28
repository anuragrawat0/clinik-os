import { HttpException, Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { forbidden, notFound, ownsResource } from '../../core/access/access';
import { AuditWriter, type AuditEvent } from '../../core/audit';
import { CLOCK, type Clock } from '../../core/clock/clock';
import { branches } from '../../core/db/schema/m1a';
import { doctors, patients } from '../../core/db/schema/m2a';
import { encounters, soapNotes } from '../../core/db/schema/m3a';
import { DomainEventBus, type DomainEvents, type EventContext } from '../../core/events';
import type { TenantOperation } from '../../core/tenancy-context/request-transaction';
import { AppointmentService } from '../scheduling';
import { OrganizationService } from '../tenancy';
import type { SoapInput } from './emr-input';

type Soap = typeof soapNotes.$inferSelect;
type RequestMeta = Pick<EventContext, 'requestId'>;

export const encounterFields = {
  id: encounters.id,
  patientId: encounters.patientId,
  doctorId: encounters.doctorId,
  branchId: encounters.branchId,
  appointmentId: encounters.appointmentId,
  encounterType: encounters.encounterType,
  status: encounters.status,
  startedAt: encounters.startedAt,
  endedAt: encounters.endedAt,
  closedAt: encounters.closedAt,
};

export function invalidTransition(): never {
  throw new HttpException({ code: 'INVALID_TRANSITION' }, 409);
}

function soapView(note: Soap) {
  const {
    id,
    version,
    draftRevision,
    status,
    subjective,
    objective,
    assessment,
    plan,
    amendmentReason,
    signedAt,
    updatedAt,
  } = note;
  return {
    id,
    version,
    status,
    subjective,
    objective,
    assessment,
    plan,
    amendmentReason,
    signedAt,
    updatedAt,
    etag: `"${version}-${draftRevision}"`,
  };
}

@Injectable()
export class EncounterService implements OnModuleInit {
  constructor(
    @Inject(AppointmentService) private readonly appointments: AppointmentService,
    @Inject(OrganizationService) private readonly organization: OrganizationService,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(DomainEventBus) private readonly events: DomainEventBus,
  ) {}

  onModuleInit() {
    this.events.subscribe('appointment.completed', (event, context) =>
      this.completeAppointment(event, context),
    );
    this.events.subscribe('staff.role_changed', (event, context) =>
      this.vetoRoleRemoval(event, context),
    );
  }

  record(
    actor: Pick<TenantOperation, 'orgId' | 'tx' | 'userId'>,
    meta: RequestMeta,
    entry: Pick<
      AuditEvent,
      'action' | 'patientId' | 'resourceType' | 'resourceId' | 'metadata' | 'changedFields'
    >,
  ) {
    return this.audit.record(
      {
        ...entry,
        ...meta,
        organizationId: actor.orgId,
        actorUserId: actor.userId,
        outcome: 'success',
      },
      actor.tx,
    );
  }

  private async vetoRoleRemoval(
    { orgId, userId, before, after }: DomainEvents['staff.role_changed'],
    { tx }: EventContext,
  ) {
    const removed = before.flatMap(({ role, branchId }) =>
      role === 'doctor' &&
      branchId &&
      !after.some((grant) => grant.role === role && grant.branchId === branchId)
        ? [branchId]
        : [],
    );
    if (!removed.length) return;
    const [open] = await tx
      .select({ id: encounters.id })
      .from(encounters)
      .innerJoin(
        doctors,
        and(eq(doctors.organizationId, orgId), eq(doctors.id, encounters.doctorId)),
      )
      .where(
        and(
          eq(encounters.organizationId, orgId),
          eq(doctors.userId, userId),
          eq(encounters.status, 'open'),
          inArray(encounters.branchId, removed),
        ),
      )
      .limit(1);
    if (open) throw new HttpException({ code: 'DOCTOR_HAS_SCHEDULE' }, 409);
  }

  async open(actor: TenantOperation, appointmentId: string, meta: RequestMeta) {
    const { appointment, now } = await this.appointments.startVisit(actor, appointmentId, meta);
    const [patient] = await actor.tx
      .select({ status: patients.verificationStatus })
      .from(patients)
      .where(and(eq(patients.organizationId, actor.orgId), eq(patients.id, appointment.patientId)))
      .for('share');
    if (patient?.status !== 'verified')
      throw new HttpException({ code: 'PATIENT_NOT_VERIFIED' }, 422);
    const [encounter] = await actor.tx
      .insert(encounters)
      .values({
        organizationId: actor.orgId,
        appointmentId,
        branchId: appointment.branchId,
        doctorId: appointment.doctorId,
        patientId: appointment.patientId,
        encounterType: appointment.visitMode,
        startedAt: now,
        reasonText: appointment.reason,
      })
      .onConflictDoNothing({ target: [encounters.organizationId, encounters.appointmentId] })
      .returning({ id: encounters.id, patientId: encounters.patientId });
    if (!encounter) throw new HttpException({ code: 'ENCOUNTER_ALREADY_EXISTS' }, 409);
    await actor.tx.insert(soapNotes).values({
      organizationId: actor.orgId,
      encounterId: encounter.id,
      authorDoctorId: appointment.doctorId,
      version: 1,
    });
    await this.record(actor, meta, {
      action: 'encounter.open',
      resourceType: 'encounter',
      resourceId: encounter.id,
      patientId: encounter.patientId,
      metadata: { appointmentId, status: 'open' },
    });
    return encounter;
  }

  private async completeAppointment(
    { orgId, appointmentId, now }: DomainEvents['appointment.completed'],
    context: EventContext,
  ) {
    const { tx } = context;
    const [encounter] = await tx
      .select()
      .from(encounters)
      .where(and(eq(encounters.organizationId, orgId), eq(encounters.appointmentId, appointmentId)))
      .for('no key update');
    if (!encounter) throw new HttpException({ code: 'ENCOUNTER_NOT_SIGNED' }, 409);
    if (encounter.status !== 'open') invalidTransition();
    const actor = { tx, orgId, userId: context.actorUserId };
    const latest = await this.latestNote(actor, encounter.id);
    if (latest?.status !== 'signed') throw new HttpException({ code: 'ENCOUNTER_NOT_SIGNED' }, 409);
    await tx
      .update(encounters)
      .set({ status: 'closed', endedAt: now, closedAt: now })
      .where(and(eq(encounters.organizationId, orgId), eq(encounters.id, encounter.id)));
    await this.record(
      actor,
      { requestId: context.requestId },
      {
        action: 'encounter.close',
        resourceType: 'encounter',
        resourceId: encounter.id,
        patientId: encounter.patientId,
        metadata: { status: 'closed' },
      },
    );
  }

  async close(actor: TenantOperation, id: string, meta: RequestMeta) {
    const encounter = await this.load(actor, id);
    if (!encounter.appointmentId || encounter.status !== 'open') invalidTransition();
    return this.appointments.transition(actor, encounter.appointmentId, 'completed', meta);
  }

  async load(actor: TenantOperation, id: string) {
    const [row] = await actor.tx
      .select()
      .from(encounters)
      .where(and(eq(encounters.organizationId, actor.orgId), eq(encounters.id, id)));
    return row ?? notFound();
  }

  async workspace(
    actor: TenantOperation,
    key: { encounterId: string } | { appointmentId: string },
  ) {
    const [row] = await actor.tx
      .select({
        ...encounterFields,
        firstName: patients.firstName,
        lastName: patients.lastName,
        mrn: patients.mrn,
        timezone: branches.timezone,
        doctorUserId: doctors.userId,
      })
      .from(encounters)
      .innerJoin(
        patients,
        and(eq(patients.organizationId, actor.orgId), eq(patients.id, encounters.patientId)),
      )
      .leftJoin(
        branches,
        and(eq(branches.organizationId, actor.orgId), eq(branches.id, encounters.branchId)),
      )
      .leftJoin(
        doctors,
        and(eq(doctors.organizationId, actor.orgId), eq(doctors.id, encounters.doctorId)),
      )
      .where(
        and(
          eq(encounters.organizationId, actor.orgId),
          'encounterId' in key
            ? eq(encounters.id, key.encounterId)
            : eq(encounters.appointmentId, key.appointmentId),
        ),
      );
    if (!row) notFound();
    const { doctorUserId, firstName, lastName, ...encounter } = row;
    const [draft, current] = await this.noteHeads(actor, encounter.id);
    return {
      ...encounter,
      patientName: `${firstName} ${lastName}`,
      canAuthor: doctorUserId === actor.userId,
      draft: draft ? soapView(draft) : null,
      currentNote: current ? soapView(current) : null,
    };
  }

  private async noteHeads(actor: TenantOperation, id: string) {
    const [latest, prior] = await actor.tx
      .select()
      .from(soapNotes)
      .where(and(eq(soapNotes.organizationId, actor.orgId), eq(soapNotes.encounterId, id)))
      .orderBy(desc(soapNotes.version))
      .limit(2);
    if (!latest || latest.status === 'signed') return [null, latest] as const;
    return [latest, prior] as const;
  }

  private async latestNote(actor: Pick<TenantOperation, 'tx' | 'orgId'>, id: string) {
    const [note] = await actor.tx
      .select()
      .from(soapNotes)
      .where(and(eq(soapNotes.organizationId, actor.orgId), eq(soapNotes.encounterId, id)))
      .orderBy(desc(soapNotes.version))
      .limit(1);
    return note;
  }

  async history(actor: TenantOperation, encounterId: string) {
    const encounter = await this.load(actor, encounterId);
    const notes = await actor.tx
      .select()
      .from(soapNotes)
      .where(
        and(
          eq(soapNotes.organizationId, actor.orgId),
          eq(soapNotes.encounterId, encounterId),
          eq(soapNotes.status, 'signed'),
        ),
      )
      .orderBy(desc(soapNotes.version));
    return { patientId: encounter.patientId, notes: notes.map(soapView) };
  }

  async requireAuthor(actor: TenantOperation, id: string) {
    await this.organization.lockForMember(actor, 'clinical.write');
    const [row] = await actor.tx
      .select({ encounter: encounters, userId: doctors.userId })
      .from(encounters)
      .leftJoin(
        doctors,
        and(eq(doctors.organizationId, actor.orgId), eq(doctors.id, encounters.doctorId)),
      )
      .where(and(eq(encounters.organizationId, actor.orgId), eq(encounters.id, id)))
      .for('no key update', { of: encounters });
    if (!row) notFound();
    if (
      !row.encounter.doctorId ||
      !ownsResource(
        {
          userId: actor.userId,
          doctorId: row.userId === actor.userId ? row.encounter.doctorId : null,
        },
        row.encounter,
      )
    )
      forbidden();
    return { ...row.encounter, doctorId: row.encounter.doctorId };
  }

  async saveNote(
    actor: TenantOperation,
    id: string,
    match: string,
    input: SoapInput,
    meta: RequestMeta,
  ) {
    return this.updateDraft(actor, id, match, input, meta);
  }

  async signNote(actor: TenantOperation, id: string, match: string, meta: RequestMeta) {
    return this.updateDraft(actor, id, match, null, meta);
  }

  private async updateDraft(
    actor: TenantOperation,
    id: string,
    match: string,
    input: SoapInput | null,
    meta: RequestMeta,
  ) {
    const encounter = await this.requireAuthor(actor, id);
    if (encounter.status === 'entered_in_error') invalidTransition();
    const draft = await this.latestNote(actor, id);
    if (!draft || draft.status !== 'draft')
      throw new HttpException({ code: 'NOTE_NOT_DRAFT' }, 409);
    if (soapView(draft).etag !== match) throw new HttpException({ code: 'VERSION_CONFLICT' }, 409);
    const [saved] = await actor.tx
      .update(soapNotes)
      .set(
        input
          ? { ...input, draftRevision: draft.draftRevision + 1 }
          : { status: 'signed', signedAt: this.clock.now() },
      )
      .where(and(eq(soapNotes.organizationId, actor.orgId), eq(soapNotes.id, draft.id)))
      .returning();
    await this.record(actor, meta, {
      action: input ? 'soap_note.save' : 'soap_note.sign',
      resourceType: 'soap_note',
      resourceId: saved.id,
      patientId: encounter.patientId,
      metadata: { encounterId: id, status: saved.status },
      changedFields: input ? Object.keys(input) : ['status', 'signedAt'],
    });
    return soapView(saved);
  }

  async amend(actor: TenantOperation, id: string, reason: string, meta: RequestMeta) {
    const encounter = await this.requireAuthor(actor, id);
    if (encounter.status === 'entered_in_error') invalidTransition();
    const current = await this.latestNote(actor, id);
    if (!current || current.status !== 'signed') invalidTransition();
    const { subjective, objective, assessment, plan } = current;
    const [draft] = await actor.tx
      .insert(soapNotes)
      .values({
        organizationId: actor.orgId,
        encounterId: id,
        authorDoctorId: encounter.doctorId,
        version: current.version + 1,
        amendmentReason: reason,
        subjective,
        objective,
        assessment,
        plan,
      })
      .returning();
    await this.record(actor, meta, {
      action: 'soap_note.amend',
      patientId: encounter.patientId,
      resourceType: 'soap_note',
      resourceId: draft.id,
      metadata: { encounterId: id, previousNoteId: current.id, status: 'draft' },
    });
    return soapView(draft);
  }
}
