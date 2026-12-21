import { and, desc, eq, inArray, isNotNull, isNull, ne, or, sql } from 'drizzle-orm';
import { notFound } from '../../core/access/access';
import { branches } from '../../core/db/schema/m1a';
import { doctors } from '../../core/db/schema/m2a';
import {
  diagnoses as d,
  encounters as e,
  prescriptions as rx,
  prescriptionItems as item,
} from '../../core/db/schema/m3a';
import { files, observations as lab } from '../../core/db/schema/m3b';
import type { Profile } from './portal-access';
import type { PortalVisitDto, PortalPrescriptionDto, PortalDiagnosisDto } from './portal.dto';

function closedOrStandalone(
  { orgId, patientId }: Profile,
  column: typeof d.encounterId | typeof rx.encounterId | typeof lab.encounterId,
) {
  return or(
    isNull(column),
    sql`exists (select 1 from ${e} where ${e.organizationId}=${orgId} and ${e.patientId}=${patientId} and ${e.id}=${column} and ${e.status}='closed')`,
  );
}

async function confirmed(p: Profile) {
  return p.tx
    .select({
      visit: d.encounterId,
      display: d.display,
      code: d.code,
      codeSystem: d.codeSystem,
      clinicalStatus: d.clinicalStatus,
      onsetDate: d.onsetDate,
    })
    .from(d)
    .where(
      and(
        eq(d.organizationId, p.orgId),
        eq(d.patientId, p.patientId),
        eq(d.verificationStatus, 'confirmed'),
        closedOrStandalone(p, d.encounterId),
      ),
    )
    .orderBy(desc(d.createdAt), d.id);
}

async function signed(p: Profile) {
  const rows = await p.tx
    .select({ id: rx.id, visit: rx.encounterId, status: rx.status, signedAt: rx.signedAt })
    .from(rx)
    .where(
      and(
        eq(rx.organizationId, p.orgId),
        eq(rx.patientId, p.patientId),
        isNotNull(rx.signedAt),
        inArray(rx.status, ['active', 'completed']),
        closedOrStandalone(p, rx.encounterId),
      ),
    )
    .orderBy(desc(rx.signedAt), rx.id);
  if (!rows.length) return [];
  const items = await p.tx
    .select({
      parent: item.prescriptionId,
      medication: item.medicationDisplay,
      dose: item.dose,
      route: item.route,
      frequency: item.frequency,
      durationDays: item.durationDays,
      instructions: item.instructions,
      quantity: item.quantity,
      refills: item.refills,
    })
    .from(item)
    .where(
      and(
        eq(item.organizationId, p.orgId),
        inArray(
          item.prescriptionId,
          rows.map((r) => r.id),
        ),
      ),
    )
    .orderBy(item.sortOrder, item.id);
  return rows.map((r) => ({
    visit: r.visit,
    status: r.status,
    signedAt: r.signedAt!,
    items: items
      .filter((i) => i.parent === r.id)
      .map(
        ({
          medication,
          dose,
          route,
          frequency,
          durationDays,
          instructions,
          quantity,
          refills,
        }) => ({
          medication,
          dose,
          route,
          frequency,
          durationDays,
          instructions,
          quantity,
          refills,
        }),
      ),
  }));
}
function diagnosis({ display, code, codeSystem, clinicalStatus, onsetDate }: PortalDiagnosisDto) {
  return { display, code, codeSystem, clinicalStatus, onsetDate };
}
function prescription({ status, signedAt, items }: PortalPrescriptionDto) {
  return { status, signedAt, items };
}
export async function diagnoses(p: Profile) {
  return (await confirmed(p)).map(diagnosis);
}
export async function prescriptions(p: Profile) {
  return (await signed(p)).map(prescription);
}

export async function visits(p: Profile): Promise<PortalVisitDto[]> {
  const rows = await p.tx
    .select({
      id: e.id,
      startedAt: e.startedAt,
      visitType: e.encounterType,
      facility: e.externalFacilityName,
      doctor: doctors.displayName,
      branch: branches.name,
      timezone: branches.timezone,
      summary: sql<
        string | null
      >`case when ${e.patientSummaryReleasedAt} is not null then ${e.patientSummary} end`,
    })
    .from(e)
    .leftJoin(doctors, and(eq(doctors.organizationId, p.orgId), eq(doctors.id, e.doctorId)))
    .leftJoin(branches, and(eq(branches.organizationId, p.orgId), eq(branches.id, e.branchId)))
    .where(and(eq(e.organizationId, p.orgId), eq(e.patientId, p.patientId), eq(e.status, 'closed')))
    .orderBy(desc(e.startedAt), e.id);
  if (!rows.length) return [];
  const conditions = await confirmed(p);
  const medications = await signed(p);
  return rows.map(({ id, startedAt, visitType, facility, doctor, branch, timezone, summary }) => {
    const diagnoses = conditions.filter((d) => d.visit === id).map(diagnosis);
    if (visitType === 'imported') return { startedAt, facility, diagnoses };
    return {
      startedAt,
      visitType,
      doctor,
      branch,
      timezone,
      diagnoses,
      prescriptions: medications.filter((r) => r.visit === id).map(prescription),
      ...(summary ? { patientSummary: summary } : {}),
    };
  });
}

function released(p: Profile) {
  return and(
    eq(lab.organizationId, p.orgId),
    eq(lab.patientId, p.patientId),
    eq(lab.category, 'laboratory'),
    ne(lab.status, 'entered_in_error'),
    isNotNull(lab.releasedToPatientAt),
  );
}
function attachment(p: Profile) {
  return and(
    eq(files.id, lab.fileId),
    eq(files.organizationId, p.orgId),
    eq(files.patientId, p.patientId),
    eq(files.purpose, 'lab_report'),
    eq(files.status, 'available'),
  );
}
export function labs(p: Profile) {
  return p.tx
    .select({
      display: lab.display,
      effectiveAt: lab.effectiveAt,
      valueNumeric: lab.valueNumeric,
      valueText: lab.valueText,
      unit: lab.unit,
      interpretation: lab.interpretation,
      referenceLow: lab.referenceLow,
      referenceHigh: lab.referenceHigh,
      reportId: files.id,
    })
    .from(lab)
    .leftJoin(files, attachment(p))
    .where(released(p))
    .orderBy(desc(lab.releasedToPatientAt), lab.id);
}
export async function report(p: Profile, id: string) {
  const [row] = await p.tx
    .select({ file: files })
    .from(lab)
    .innerJoin(files, attachment(p))
    .where(and(released(p), eq(files.id, id)))
    .limit(1);
  return row?.file ?? notFound();
}
