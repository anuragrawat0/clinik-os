import { HttpException, Inject, Injectable } from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import { notFound } from '../../core/access/access';
import { CLOCK, type Clock } from '../../core/clock/clock';
import { branches } from '../../core/db/schema/m1a';
import { doctors, patients } from '../../core/db/schema/m2a';
import { encounters, soapNotes } from '../../core/db/schema/m3a';
import type { TenantOperation } from '../../core/tenancy-context/request-transaction';
import { EncounterService, invalidTransition } from './encounter.service';

const fields = {
  text: encounters.patientSummary,
  releasedAt: encounters.patientSummaryReleasedAt,
  patientId: encounters.patientId,
};

@Injectable()
export class VisitSummaryService {
  constructor(
    @Inject(EncounterService) private readonly visits: EncounterService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async read(actor: TenantOperation, id: string) {
    const { orgId, tx, userId } = actor;
    const [row] = await tx
      .select({ ...fields, author: doctors.userId, status: encounters.status })
      .from(encounters)
      .leftJoin(
        doctors,
        and(eq(doctors.organizationId, orgId), eq(doctors.id, encounters.doctorId)),
      )
      .where(and(eq(encounters.organizationId, orgId), eq(encounters.id, id)));
    if (!row) notFound();
    const { patientId, author, status, ...summary } = row;
    return {
      patientId,
      summary: {
        ...summary,
        canEdit: author === userId && status !== 'entered_in_error' && !row.releasedAt,
      },
    };
  }

  async write(actor: TenantOperation, id: string, meta: { requestId?: string }, text?: string) {
    const encounter = await this.visits.requireAuthor(actor, id);
    if (encounter.patientSummaryReleasedAt)
      throw new HttpException({ code: 'SUMMARY_RELEASED' }, 409);
    const release = text === undefined;
    if (
      encounter.status === 'entered_in_error' ||
      (release && (encounter.status !== 'closed' || !encounter.patientSummary?.trim()))
    )
      invalidTransition();
    const [row] = await actor.tx
      .update(encounters)
      .set(release ? { patientSummaryReleasedAt: this.clock.now() } : { patientSummary: text })
      .where(and(eq(encounters.organizationId, actor.orgId), eq(encounters.id, id)))
      .returning(fields);
    await this.visits.record(actor, meta, {
      action: release ? 'visit_summary.release' : 'visit_summary.write',
      resourceType: 'visit_summary',
      resourceId: id,
      patientId: row.patientId,
      changedFields: [release ? 'patientSummaryReleasedAt' : 'patientSummary'],
    });
    return { text: row.text, releasedAt: row.releasedAt, canEdit: !release };
  }

  openVisits({ tx, orgId, userId }: TenantOperation) {
    return tx
      .select({
        id: encounters.id,
        patientId: encounters.patientId,
        mrn: patients.mrn,
        startedAt: encounters.startedAt,
        timezone: branches.timezone,
        unsigned: soapNotes.id,
      })
      .from(encounters)
      .innerJoin(
        doctors,
        and(eq(doctors.organizationId, orgId), eq(doctors.id, encounters.doctorId)),
      )
      .innerJoin(
        patients,
        and(eq(patients.organizationId, orgId), eq(patients.id, encounters.patientId)),
      )
      .innerJoin(
        branches,
        and(eq(branches.organizationId, orgId), eq(branches.id, encounters.branchId)),
      )
      .leftJoin(
        soapNotes,
        and(
          eq(soapNotes.organizationId, orgId),
          eq(soapNotes.encounterId, encounters.id),
          eq(soapNotes.status, 'draft'),
        ),
      )
      .where(
        and(
          eq(encounters.organizationId, orgId),
          eq(doctors.userId, userId),
          eq(encounters.status, 'open'),
        ),
      )
      .orderBy(desc(encounters.startedAt), encounters.id);
  }
}
