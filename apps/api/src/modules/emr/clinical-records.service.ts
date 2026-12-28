import { AuditWriter } from '../../core/audit';
import { preventSelfAction } from '../../core/access/self-action';
import { HttpException, Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { forbidden, notFound } from '../../core/access/access';
import { CLOCK, type Clock } from '../../core/clock/clock';
import { branches, organizations } from '../../core/db/schema/m1a';
import { doctors, patients } from '../../core/db/schema/m2a';
import {
  allergies,
  diagnoses,
  encounters,
  prescriptionItems,
  prescriptions,
} from '../../core/db/schema/m3a';
import { cursorPageWithPosition, cursorTimestamp, readCursor } from '../../core/pagination/cursor';
import type { TenantOperation } from '../../core/tenancy-context/request-transaction';
import { OrganizationService } from '../tenancy';
import type { AllergyInput, DiagnosisUpdate, PrescriptionInput, diagnosisInput } from './emr-input';
import { EncounterService, encounterFields, invalidTransition } from './encounter.service';
import { chartPageSize, LabService } from './lab.service';

type RequestMeta = { requestId?: string };
type Diagnosis = ReturnType<typeof diagnosisInput.parse>;
type Prescription = typeof prescriptions.$inferSelect;
type PrescriptionTarget = 'active' | 'cancelled' | 'completed';

const diagnosisFields = {
  id: diagnoses.id,
  codeSystem: diagnoses.codeSystem,
  code: diagnoses.code,
  display: diagnoses.display,
  clinicalStatus: diagnoses.clinicalStatus,
  verificationStatus: diagnoses.verificationStatus,
  encounterId: diagnoses.encounterId,
  abatementDate: diagnoses.abatementDate,
};
const allergyFields = {
  id: allergies.id,
  substanceDisplay: allergies.substanceDisplay,
  substanceCode: allergies.substanceCode,
  substanceCodeSystem: allergies.substanceCodeSystem,
  category: allergies.category,
  reaction: allergies.reaction,
  criticality: allergies.criticality,
  status: allergies.status,
};

function prescriptionView(
  { id, status, signedAt, notes }: Prescription,
  rows: (typeof prescriptionItems.$inferSelect)[],
) {
  return {
    id,
    status,
    signedAt,
    notes,
    items: rows.map(
      ({
        id,
        medicationDisplay,
        medicationCode,
        medicationCodeSystem,
        dose,
        route,
        frequency,
        durationDays,
        quantity,
        refills,
        instructions,
      }) => ({
        id,
        medicationDisplay,
        medicationCode,
        medicationCodeSystem,
        dose,
        route,
        frequency,
        durationDays,
        quantity,
        refills,
        instructions,
      }),
    ),
  };
}

const transitionSources = {
  active: ['draft'],
  cancelled: ['draft', 'active'],
  completed: ['active'],
} as const satisfies Record<PrescriptionTarget, readonly Prescription['status'][]>;

@Injectable()
export class ClinicalRecordsService {
  constructor(
    @Inject(EncounterService) private readonly visits: EncounterService,
    @Inject(OrganizationService) private readonly organization: OrganizationService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(LabService) private readonly labs: LabService,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
  ) {}

  async chart(actor: TenantOperation, patientId: string) {
    const { tx, orgId } = actor;
    const [patient] = await tx
      .select({
        firstName: patients.firstName,
        lastName: patients.lastName,
        mrn: patients.mrn,
        timezone: organizations.defaultTimezone,
      })
      .from(patients)
      .innerJoin(organizations, eq(organizations.id, patients.organizationId))
      .where(and(eq(patients.organizationId, orgId), eq(patients.id, patientId)));
    if (!patient) notFound();
    const patientAllergies = await tx
      .select(allergyFields)
      .from(allergies)
      .where(and(eq(allergies.organizationId, orgId), eq(allergies.patientId, patientId)))
      .orderBy(desc(allergies.createdAt), asc(allergies.id));
    const problems = await tx
      .select({
        ...diagnosisFields,
        encounterStatus: encounters.status,
        doctorUserId: doctors.userId,
      })
      .from(diagnoses)
      .leftJoin(
        encounters,
        and(
          eq(encounters.organizationId, orgId),
          eq(encounters.id, diagnoses.encounterId),
          eq(encounters.patientId, diagnoses.patientId),
        ),
      )
      .leftJoin(
        doctors,
        and(eq(doctors.organizationId, orgId), eq(doctors.id, encounters.doctorId)),
      )
      .where(
        and(
          eq(diagnoses.organizationId, orgId),
          eq(diagnoses.patientId, patientId),
          inArray(diagnoses.verificationStatus, ['confirmed', 'provisional']),
        ),
      )
      .orderBy(desc(diagnoses.createdAt), asc(diagnoses.id));
    const medications = await this.listPrescriptions(actor, patientId, 'patient');
    const labs = await this.labs.chartLabs(actor, patientId);
    const visits = await this.chartVisits(actor, patientId);
    // Allergies, problems and medications are always complete. Only labs and visits have pages.
    return {
      patientName: `${patient.firstName} ${patient.lastName}`,
      mrn: patient.mrn,
      timezone: patient.timezone,
      allergies: patientAllergies,
      medications,
      labs: labs.items,
      labsNextCursor: labs.nextCursor,
      vitals: await this.labs.chartVitals(actor, patientId),
      timeline: visits.items,
      timelineNextCursor: visits.nextCursor,
      problems: problems.map(({ doctorUserId, encounterStatus, ...problem }) => ({
        ...problem,
        canCorrect:
          doctorUserId === actor.userId &&
          (encounterStatus === 'open' || encounterStatus === 'closed'),
      })),
    };
  }

  async olderLabs(actor: TenantOperation, patientId: string, cursor: unknown) {
    await this.requirePatient(actor, patientId);
    return this.labs.chartLabs(actor, patientId, cursor);
  }

  async olderVisits(actor: TenantOperation, patientId: string, cursor: unknown) {
    await this.requirePatient(actor, patientId);
    return this.chartVisits(actor, patientId, cursor);
  }

  private async requirePatient({ tx, orgId }: TenantOperation, patientId: string) {
    const [patient] = await tx
      .select({ id: patients.id })
      .from(patients)
      .where(and(eq(patients.organizationId, orgId), eq(patients.id, patientId)));
    if (!patient) notFound();
  }

  /** One page of visits, newest first. Without a cursor it is the page the chart shows. */
  private async chartVisits({ tx, orgId }: TenantOperation, patientId: string, cursor?: unknown) {
    const position = readCursor(cursor, z.guid());
    const rows = await tx
      .select({
        visit: {
          ...encounterFields,
          timezone: branches.timezone,
          externalProviderName: encounters.externalProviderName,
          externalFacilityName: encounters.externalFacilityName,
        },
        cursorAt: cursorTimestamp(encounters.startedAt),
      })
      .from(encounters)
      .leftJoin(
        branches,
        and(eq(branches.organizationId, orgId), eq(branches.id, encounters.branchId)),
      )
      .where(
        and(
          eq(encounters.organizationId, orgId),
          eq(encounters.patientId, patientId),
          inArray(encounters.status, ['open', 'closed']),
          // The first condition lets the patient index skip newer rows. The second breaks ties.
          position &&
            and(
              sql`${encounters.startedAt} <= ${position.at}::timestamptz`,
              sql`(${encounters.startedAt} < ${position.at}::timestamptz OR ${encounters.id} > ${position.id}::uuid)`,
            ),
        ),
      )
      .orderBy(desc(encounters.startedAt), asc(encounters.id))
      .limit(chartPageSize + 1);
    const page = cursorPageWithPosition(rows, chartPageSize, (row) => [row.cursorAt, row.visit.id]);
    return { items: page.items.map(({ visit }) => visit), nextCursor: page.nextCursor };
  }

  async listDiagnoses(actor: TenantOperation, encounterId: string) {
    const encounter = await this.visits.load(actor, encounterId);
    const rows = await actor.tx
      .select(diagnosisFields)
      .from(diagnoses)
      .where(and(eq(diagnoses.organizationId, actor.orgId), eq(diagnoses.encounterId, encounterId)))
      .orderBy(desc(diagnoses.createdAt), asc(diagnoses.id));
    return { patientId: encounter.patientId, diagnoses: rows };
  }

  async addDiagnosis(
    actor: TenantOperation,
    encounterId: string,
    input: Diagnosis,
    meta: RequestMeta,
  ) {
    const encounter = await this.visits.requireAuthor(actor, encounterId);
    if (encounter.status !== 'open') invalidTransition();
    const [row] = await actor.tx
      .insert(diagnoses)
      .values({
        ...input,
        organizationId: actor.orgId,
        encounterId,
        patientId: encounter.patientId,
        recordedByDoctorId: encounter.doctorId,
      })
      .returning(diagnosisFields);
    await this.visits.record(actor, meta, {
      action: 'diagnosis.create',
      resourceType: 'diagnosis',
      resourceId: row.id,
      patientId: encounter.patientId,
      metadata: { encounterId },
    });
    return row;
  }

  async updateDiagnosis(
    actor: TenantOperation,
    encounterId: string,
    id: string,
    input: DiagnosisUpdate,
    meta: RequestMeta,
  ) {
    const encounter = await this.visits.requireAuthor(actor, encounterId);
    const matching = and(
      eq(diagnoses.organizationId, actor.orgId),
      eq(diagnoses.encounterId, encounterId),
      eq(diagnoses.patientId, encounter.patientId),
      eq(diagnoses.id, id),
    );
    const [current] = await actor.tx.select().from(diagnoses).where(matching).for('no key update');
    if (!current) notFound();
    if (
      encounter.status === 'entered_in_error' ||
      current.verificationStatus === 'entered_in_error'
    )
      invalidTransition();

    const { clinicalStatus, verificationStatus, abatementDate, reasonCode } = input;
    const resolve =
      clinicalStatus === 'resolved' &&
      verificationStatus === undefined &&
      reasonCode === undefined &&
      current.clinicalStatus !== 'resolved' &&
      (!current.onsetDate || !abatementDate || abatementDate >= current.onsetDate);
    const correct =
      verificationStatus === 'entered_in_error' &&
      clinicalStatus === undefined &&
      abatementDate === undefined &&
      reasonCode !== undefined;
    if (!resolve && !correct) invalidTransition();
    const updates = resolve
      ? { clinicalStatus, ...(abatementDate === undefined ? {} : { abatementDate }) }
      : { verificationStatus };
    const [row] = await actor.tx
      .update(diagnoses)
      .set(updates)
      .where(matching)
      .returning(diagnosisFields);
    await this.visits.record(actor, meta, {
      action: 'diagnosis.update',
      resourceType: 'diagnosis',
      resourceId: id,
      patientId: encounter.patientId,
      changedFields: Object.keys(updates),
      metadata: correct ? { reasonCode } : undefined,
    });
    return row;
  }

  async saveAllergy(
    actor: TenantOperation,
    patientId: string,
    input: AllergyInput,
    meta: RequestMeta,
    id?: string,
  ) {
    await this.organization.lockForMember(actor, 'clinical.allergy.write');
    const { tx, orgId } = actor;
    const [doctor] = await tx
      .select({ id: doctors.id })
      .from(doctors)
      .where(
        and(
          eq(doctors.organizationId, orgId),
          eq(doctors.userId, actor.userId),
          eq(doctors.isActive, true),
        ),
      );
    if (!doctor) forbidden();
    const [patient] = await tx
      .select({ id: patients.id })
      .from(patients)
      .where(and(eq(patients.organizationId, orgId), eq(patients.id, patientId)));
    if (!patient) notFound();

    const [row] = id
      ? await tx
          .update(allergies)
          .set(input)
          .where(
            and(
              eq(allergies.organizationId, orgId),
              eq(allergies.patientId, patientId),
              eq(allergies.id, id),
            ),
          )
          .returning(allergyFields)
      : await tx
          .insert(allergies)
          .values({ ...input, organizationId: orgId, patientId, recordedByDoctorId: doctor.id })
          .returning(allergyFields);
    if (!row) notFound();
    await this.visits.record(actor, meta, {
      action: id ? 'allergy.update' : 'allergy.create',
      resourceType: 'allergy',
      resourceId: row.id,
      patientId,
      changedFields: Object.keys(input),
    });
    return row;
  }

  async encounterPrescriptions(actor: TenantOperation, encounterId: string) {
    const encounter = await this.visits.load(actor, encounterId);
    return {
      patientId: encounter.patientId,
      prescriptions: await this.listPrescriptions(actor, encounterId, 'encounter'),
    };
  }

  private async listPrescriptions(
    { tx, orgId }: TenantOperation,
    id: string,
    scope: 'patient' | 'encounter',
  ) {
    const rows = await tx
      .select()
      .from(prescriptions)
      .where(
        and(
          eq(prescriptions.organizationId, orgId),
          scope === 'patient'
            ? and(eq(prescriptions.patientId, id), eq(prescriptions.status, 'active'))
            : eq(prescriptions.encounterId, id),
        ),
      )
      .orderBy(desc(prescriptions.createdAt), asc(prescriptions.id));
    if (!rows.length) return [];
    const items = await tx
      .select()
      .from(prescriptionItems)
      .where(
        and(
          eq(prescriptionItems.organizationId, orgId),
          inArray(
            prescriptionItems.prescriptionId,
            rows.map((row) => row.id),
          ),
        ),
      )
      .orderBy(asc(prescriptionItems.sortOrder), asc(prescriptionItems.id));

    const byPrescription = new Map<string, typeof items>();
    for (const item of items) {
      const group = byPrescription.get(item.prescriptionId) ?? [];
      group.push(item);
      byPrescription.set(item.prescriptionId, group);
    }
    return rows.map((row) => prescriptionView(row, byPrescription.get(row.id) ?? []));
  }

  async savePrescription(
    actor: TenantOperation,
    encounterId: string,
    input: PrescriptionInput,
    meta: RequestMeta,
    id?: string,
  ) {
    const encounter = await this.visits.requireAuthor(actor, encounterId);
    if (encounter.status !== 'open') invalidTransition();
    const { tx, orgId } = actor;
    let row: Prescription;
    if (id) {
      const current = await this.loadPrescription(actor, encounterId, id);
      if (current.status !== 'draft') invalidTransition();
      [row] = await tx
        .update(prescriptions)
        .set({ notes: input.notes ?? null })
        .where(and(eq(prescriptions.organizationId, orgId), eq(prescriptions.id, id)))
        .returning();
      await tx
        .delete(prescriptionItems)
        .where(
          and(
            eq(prescriptionItems.organizationId, orgId),
            eq(prescriptionItems.prescriptionId, id),
          ),
        );
    } else {
      [row] = await tx
        .insert(prescriptions)
        .values({
          organizationId: orgId,
          patientId: encounter.patientId,
          encounterId,
          notes: input.notes,
          prescriberDoctorId: encounter.doctorId,
        })
        .returning();
    }

    const items = await tx
      .insert(prescriptionItems)
      .values(
        input.items.map((item, sortOrder) => ({
          ...item,
          sortOrder,
          organizationId: orgId,
          prescriptionId: row.id,
        })),
      )
      .returning();
    await this.visits.record(actor, meta, {
      action: id ? 'prescription.update' : 'prescription.draft',
      resourceType: 'prescription',
      resourceId: row.id,
      patientId: encounter.patientId,
      metadata: { encounterId, status: 'draft' },
    });
    return prescriptionView(row, items);
  }

  private async loadPrescription({ tx, orgId }: TenantOperation, encounterId: string, id: string) {
    const [row] = await tx
      .select()
      .from(prescriptions)
      .where(
        and(
          eq(prescriptions.organizationId, orgId),
          eq(prescriptions.encounterId, encounterId),
          eq(prescriptions.id, id),
        ),
      )
      .for('no key update');
    return row ?? notFound();
  }

  async transitionPrescription(
    actor: TenantOperation,
    encounterId: string,
    id: string,
    to: PrescriptionTarget,
    meta: RequestMeta,
  ) {
    const encounter = await this.visits.requireAuthor(actor, encounterId);
    const current = await this.loadPrescription(actor, encounterId, id);
    if (to === 'active')
      await preventSelfAction(actor, encounter.patientId, this.audit, 'prescription.sign');
    if (to === 'active' && encounter.status !== 'open')
      throw new HttpException({ code: 'ENCOUNTER_CLOSED' }, 409);
    const sources: readonly Prescription['status'][] = transitionSources[to];
    if (!sources.includes(current.status) || encounter.status === 'entered_in_error')
      invalidTransition();
    const [saved] = await actor.tx
      .update(prescriptions)
      .set(to === 'active' ? { status: to, signedAt: this.clock.now() } : { status: to })
      .where(and(eq(prescriptions.organizationId, actor.orgId), eq(prescriptions.id, id)))
      .returning({
        id: prescriptions.id,
        status: prescriptions.status,
        signedAt: prescriptions.signedAt,
      });
    await this.visits.record(actor, meta, {
      action:
        to === 'active'
          ? 'prescription.sign'
          : to === 'cancelled'
            ? 'prescription.cancel'
            : 'prescription.complete',
      resourceType: 'prescription',
      resourceId: id,
      patientId: encounter.patientId,
      metadata: { encounterId, fromStatus: current.status, toStatus: to },
    });
    return saved;
  }
}
