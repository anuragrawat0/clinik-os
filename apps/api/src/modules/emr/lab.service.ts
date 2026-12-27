import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { notFound } from '../../core/access/access';
import { CLOCK, type Clock } from '../../core/clock/clock';
import { branches } from '../../core/db/schema/m1a';
import { encounters } from '../../core/db/schema/m3a';
import { labOrders, labOrderTests, observations } from '../../core/db/schema/m3b';
import { DomainEventBus } from '../../core/events';
import {
  cursorInstant,
  cursorPageWithPosition,
  cursorTimestamp,
  readCursorPosition,
} from '../../core/pagination/cursor';
import type { TenantOperation } from '../../core/tenancy-context/request-transaction';
import { FilesService } from '../files';
import { EncounterService, invalidTransition } from './encounter.service';
import type { LabOrderInput, LabResultInput } from './lab-input';

type Meta = { requestId?: string };
type Order = typeof labOrders.$inferSelect;
type Test = typeof labOrderTests.$inferSelect;

/** How many lab results or visits the chart and each older page hold. */
export const chartPageSize = 20;
const labPosition = z.tuple([cursorInstant, cursorInstant, z.guid()]);

const resultFields = {
  id: observations.id,
  encounterId: observations.encounterId,
  testId: observations.labOrderTestId,
  code: observations.code,
  display: observations.display,
  valueNumeric: observations.valueNumeric,
  valueText: observations.valueText,
  unit: observations.unit,
  referenceLow: observations.referenceLow,
  referenceHigh: observations.referenceHigh,
  interpretation: observations.interpretation,
  status: observations.status,
  errorReason: observations.errorReason,
  effectiveAt: observations.effectiveAt,
  releasedAt: observations.releasedToPatientAt,
  fileId: observations.fileId,
};

@Injectable()
export class LabService {
  constructor(
    @Inject(EncounterService) private readonly visits: EncounterService,
    @Inject(FilesService) private readonly files: FilesService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(DomainEventBus) private readonly events: DomainEventBus,
  ) {}

  async list(actor: TenantOperation, encounterId: string, statusOnly = false) {
    const encounter = await this.visits.load(actor, encounterId);
    const { tx, orgId } = actor;
    const orders = await tx
      .select({
        id: labOrders.id,
        status: labOrders.status,
        orderedAt: labOrders.orderedAt,
        ...(statusOnly
          ? {}
          : { priority: labOrders.priority, clinicalNotes: labOrders.clinicalNotes }),
      })
      .from(labOrders)
      .where(and(eq(labOrders.organizationId, orgId), eq(labOrders.encounterId, encounterId)))
      .orderBy(desc(labOrders.orderedAt), asc(labOrders.id));
    const tests = await tx
      .select({
        id: labOrderTests.id,
        labOrderId: labOrderTests.labOrderId,
        status: labOrderTests.status,
        ...(statusOnly
          ? {}
          : { loincCode: labOrderTests.loincCode, testName: labOrderTests.testName }),
      })
      .from(labOrderTests)
      .where(
        and(
          eq(labOrderTests.organizationId, orgId),
          inArray(
            labOrderTests.labOrderId,
            orders.map(({ id }) => id),
          ),
        ),
      )
      .orderBy(asc(labOrderTests.id));
    if (statusOnly)
      return {
        patientId: encounter.patientId,
        orders: orders.map(({ id, status }) => ({
          id,
          status,
          tests: tests
            .filter((test) => test.labOrderId === id)
            .map(({ id, status }) => ({ id, status })),
        })),
      };
    const results = await tx
      .select(resultFields)
      .from(observations)
      .where(
        and(
          eq(observations.organizationId, orgId),
          inArray(
            observations.labOrderTestId,
            tests.map(({ id }) => id),
          ),
        ),
      )
      .orderBy(desc(observations.createdAt), asc(observations.id));
    return {
      patientId: encounter.patientId,
      orders: orders.map((order) => ({
        ...order,
        tests: tests
          .filter((test) => test.labOrderId === order.id)
          .map((test) => ({
            ...test,
            results: results.filter((result) => result.testId === test.id),
          })),
      })),
    };
  }

  async statusForAppointment(actor: TenantOperation, appointmentId: string) {
    const [encounter] = await actor.tx
      .select({ id: encounters.id })
      .from(encounters)
      .where(
        and(
          eq(encounters.organizationId, actor.orgId),
          eq(encounters.appointmentId, appointmentId),
        ),
      );
    if (!encounter) notFound();
    return this.list(actor, encounter.id, true);
  }

  private chartObservations(
    { orgId }: TenantOperation,
    patientId: string,
    category: 'vital_signs' | 'laboratory',
  ) {
    return and(
      eq(observations.organizationId, orgId),
      eq(observations.patientId, patientId),
      eq(observations.category, category),
      ne(observations.status, 'entered_in_error'),
    );
  }

  /** The latest vital sign for each code. */
  async chartVitals(actor: TenantOperation, patientId: string) {
    const { tx, orgId } = actor;
    const newestFirst = [
      desc(observations.effectiveAt),
      desc(observations.createdAt),
      asc(observations.id),
    ];
    const latest = tx
      .selectDistinctOn([observations.code], { id: observations.id })
      .from(observations)
      .where(this.chartObservations(actor, patientId, 'vital_signs'))
      .orderBy(asc(observations.code), ...newestFirst);
    return tx
      .select({ ...resultFields, timezone: branches.timezone })
      .from(observations)
      .leftJoin(
        encounters,
        and(eq(encounters.organizationId, orgId), eq(encounters.id, observations.encounterId)),
      )
      .leftJoin(
        branches,
        and(eq(branches.organizationId, orgId), eq(branches.id, encounters.branchId)),
      )
      .where(and(eq(observations.organizationId, orgId), inArray(observations.id, latest)))
      .orderBy(...newestFirst);
  }

  /** One page of lab results, newest first. Without a cursor it is the page the chart shows. */
  async chartLabs(actor: TenantOperation, patientId: string, cursor?: unknown) {
    const { tx, orgId } = actor;
    const position = readCursorPosition(cursor, labPosition);
    const rows = await tx
      .select({
        result: { ...resultFields, timezone: branches.timezone },
        effectiveAt: cursorTimestamp(observations.effectiveAt),
        createdAt: cursorTimestamp(observations.createdAt),
      })
      .from(observations)
      .leftJoin(
        encounters,
        and(eq(encounters.organizationId, orgId), eq(encounters.id, observations.encounterId)),
      )
      .leftJoin(
        branches,
        and(eq(branches.organizationId, orgId), eq(branches.id, encounters.branchId)),
      )
      .where(
        and(
          this.chartObservations(actor, patientId, 'laboratory'),
          position && this.after(position),
        ),
      )
      .orderBy(desc(observations.effectiveAt), desc(observations.createdAt), asc(observations.id))
      .limit(chartPageSize + 1);
    const page = cursorPageWithPosition(rows, chartPageSize, (row) => [
      row.effectiveAt,
      row.createdAt,
      row.result.id,
    ]);
    return { items: page.items.map(({ result }) => result), nextCursor: page.nextCursor };
  }

  /** The first condition lets the patient index skip newer rows. The second breaks ties. */
  private after([effectiveAt, createdAt, id]: z.infer<typeof labPosition>) {
    const at = sql`(${effectiveAt}::timestamptz, ${createdAt}::timestamptz)`;
    const position = sql`(${observations.effectiveAt}, ${observations.createdAt})`;
    return and(
      sql`${observations.effectiveAt} <= ${effectiveAt}::timestamptz`,
      sql`(${position} < ${at} OR (${position} = ${at} AND ${observations.id} > ${id}::uuid))`,
    );
  }

  async create(actor: TenantOperation, encounterId: string, input: LabOrderInput, meta: Meta) {
    const encounter = await this.visits.requireAuthor(actor, encounterId);
    if (encounter.status !== 'open') invalidTransition();
    const { tx, orgId } = actor;
    const { tests, ...details } = input;
    const [order] = await tx
      .insert(labOrders)
      .values({
        ...details,
        organizationId: orgId,
        encounterId,
        patientId: encounter.patientId,
        orderingDoctorId: encounter.doctorId,
      })
      .returning({ id: labOrders.id });
    await tx
      .insert(labOrderTests)
      .values(tests.map((test) => ({ ...test, organizationId: orgId, labOrderId: order.id })));
    await this.visits.record(actor, meta, {
      action: 'lab_order.create',
      resourceType: 'lab_order',
      resourceId: order.id,
      patientId: encounter.patientId,
      metadata: { encounterId, testCount: tests.length },
    });
    return order;
  }

  private async lockOrder(
    actor: TenantOperation,
    encounterId: string,
    orderId: string,
    testId?: string,
    observationId?: string,
  ) {
    const scope = and(
      eq(labOrders.organizationId, actor.orgId),
      eq(labOrders.encounterId, encounterId),
      eq(labOrders.id, orderId),
    );
    const [exists] = await actor.tx.select({ id: labOrders.id }).from(labOrders).where(scope);
    if (!exists) notFound();
    if (testId) {
      const [test] = await actor.tx
        .select({ id: labOrderTests.id })
        .from(labOrderTests)
        .where(
          and(
            eq(labOrderTests.organizationId, actor.orgId),
            eq(labOrderTests.labOrderId, orderId),
            eq(labOrderTests.id, testId),
          ),
        );
      if (!test) notFound();
    }
    if (testId && observationId) {
      const [observation] = await actor.tx
        .select({ id: observations.id })
        .from(observations)
        .where(
          and(
            eq(observations.organizationId, actor.orgId),
            eq(observations.labOrderTestId, testId),
            eq(observations.encounterId, encounterId),
            eq(observations.id, observationId),
          ),
        );
      if (!observation) notFound();
    }
    const encounter = await this.visits.requireAuthor(actor, encounterId);
    const [order] = await actor.tx.select().from(labOrders).where(scope).for('no key update');
    if (!order) notFound();
    if (encounter.status === 'entered_in_error' || order.orderingDoctorId !== encounter.doctorId)
      invalidTransition();
    return order;
  }

  private async findTest(actor: TenantOperation, order: Order, testId: string) {
    const [test] = await actor.tx
      .select()
      .from(labOrderTests)
      .where(
        and(
          eq(labOrderTests.organizationId, actor.orgId),
          eq(labOrderTests.labOrderId, order.id),
          eq(labOrderTests.id, testId),
        ),
      );
    return test ?? notFound();
  }

  async setOrderStatus(
    actor: TenantOperation,
    encounterId: string,
    orderId: string,
    status: 'cancelled' | 'specimen_collected',
    meta: Meta,
  ) {
    const order = await this.lockOrder(actor, encounterId, orderId);
    const { tx, orgId } = actor;
    const testsScope = and(
      eq(labOrderTests.organizationId, orgId),
      eq(labOrderTests.labOrderId, orderId),
    );
    if (status === 'cancelled') {
      if (order.status !== 'ordered' && order.status !== 'specimen_collected') invalidTransition();
      const [resulted] = await tx
        .select({ id: labOrderTests.id })
        .from(labOrderTests)
        .where(and(testsScope, eq(labOrderTests.status, 'resulted')))
        .limit(1);
      if (resulted) invalidTransition();
      await tx.update(labOrderTests).set({ status }).where(testsScope);
    } else if (order.status !== 'ordered') invalidTransition();
    await tx
      .update(labOrders)
      .set({ status })
      .where(and(eq(labOrders.organizationId, orgId), eq(labOrders.id, orderId)));
    await this.visits.record(actor, meta, {
      action: `lab_order.${status}`,
      resourceType: 'lab_order',
      resourceId: orderId,
      patientId: order.patientId,
      metadata: { status },
    });
    return { id: orderId, status };
  }

  private async addResult(
    actor: TenantOperation,
    order: Order,
    test: Test,
    input: LabResultInput,
    amended = false,
  ) {
    if (input.fileId) await this.files.requireLabReport(actor, order.patientId, input.fileId);
    const [result] = await actor.tx
      .insert(observations)
      .values({
        ...input,
        organizationId: actor.orgId,
        patientId: order.patientId,
        encounterId: order.encounterId,
        labOrderTestId: test.id,
        category: 'laboratory',
        codeSystem: test.loincCode ? 'loinc' : 'local',
        code: test.loincCode ?? 'unknown',
        display: test.testName,
        effectiveAt: this.clock.now(),
        recordedBy: actor.userId,
        status: amended ? 'amended' : 'final',
      })
      .returning(resultFields);
    return result;
  }

  async enter(
    actor: TenantOperation,
    encounterId: string,
    orderId: string,
    testId: string,
    input: LabResultInput,
    meta: Meta,
  ) {
    const order = await this.lockOrder(actor, encounterId, orderId, testId);
    const test = await this.findTest(actor, order, testId);
    if (test.status !== 'pending' || !['ordered', 'specimen_collected'].includes(order.status))
      invalidTransition();
    const result = await this.addResult(actor, order, test, input);
    const { tx, orgId } = actor;
    await tx
      .update(labOrderTests)
      .set({ status: 'resulted' })
      .where(and(eq(labOrderTests.organizationId, orgId), eq(labOrderTests.id, testId)));
    const [pending] = await tx
      .select({ id: labOrderTests.id })
      .from(labOrderTests)
      .where(
        and(
          eq(labOrderTests.organizationId, orgId),
          eq(labOrderTests.labOrderId, orderId),
          eq(labOrderTests.status, 'pending'),
        ),
      )
      .limit(1);
    await tx
      .update(labOrders)
      .set({
        status: pending ? 'specimen_collected' : 'resulted',
        resultedAt: pending ? null : this.clock.now(),
      })
      .where(and(eq(labOrders.organizationId, orgId), eq(labOrders.id, orderId)));
    await this.visits.record(actor, meta, {
      action: 'lab_result.enter',
      resourceType: 'observation',
      resourceId: result.id,
      patientId: order.patientId,
      metadata: { testId, status: result.status },
    });
    return result;
  }

  private async resultScope(
    actor: TenantOperation,
    encounterId: string,
    orderId: string,
    testId: string,
    observationId: string,
  ) {
    const order = await this.lockOrder(actor, encounterId, orderId, testId, observationId);
    const test = await this.findTest(actor, order, testId);
    const scope = and(
      eq(observations.organizationId, actor.orgId),
      eq(observations.labOrderTestId, test.id),
      eq(observations.encounterId, encounterId),
      eq(observations.patientId, order.patientId),
      eq(observations.id, observationId),
    );
    const [result] = await actor.tx.select(resultFields).from(observations).where(scope);
    if (!result) notFound();
    if (test.status !== 'resulted' || !['final', 'amended'].includes(result.status))
      invalidTransition();
    return { order, test, result, scope };
  }

  async correct(
    actor: TenantOperation,
    encounterId: string,
    orderId: string,
    testId: string,
    observationId: string,
    input: LabResultInput & { reason: string },
    meta: Meta,
  ) {
    const { order, test, scope } = await this.resultScope(
      actor,
      encounterId,
      orderId,
      testId,
      observationId,
    );
    const { reason, ...replacement } = input;
    await actor.tx
      .update(observations)
      .set({ status: 'entered_in_error', errorReason: reason })
      .where(scope);
    const result = await this.addResult(actor, order, test, replacement, true);
    await this.visits.record(actor, meta, {
      action: 'lab_result.correct',
      resourceType: 'observation',
      resourceId: observationId,
      patientId: order.patientId,
      changedFields: ['status', 'errorReason'],
      metadata: { replacementId: result.id, status: 'entered_in_error' },
    });
    return result;
  }

  async release(
    actor: TenantOperation,
    encounterId: string,
    orderId: string,
    testId: string,
    observationId: string,
    meta: Meta,
  ) {
    const { order, result, scope } = await this.resultScope(
      actor,
      encounterId,
      orderId,
      testId,
      observationId,
    );
    if (result.releasedAt) invalidTransition();
    const releasedAt = this.clock.now();
    await actor.tx.update(observations).set({ releasedToPatientAt: releasedAt }).where(scope);
    await this.visits.record(actor, meta, {
      action: 'lab_result.release',
      resourceType: 'observation',
      resourceId: observationId,
      patientId: order.patientId,
      changedFields: ['releasedToPatientAt'],
    });
    await this.events.emit(
      'lab.results_released',
      { orgId: actor.orgId, patientId: order.patientId, observationId },
      { tx: actor.tx, actorUserId: actor.userId, requestId: meta.requestId },
    );
    return { ...result, releasedAt };
  }
}
