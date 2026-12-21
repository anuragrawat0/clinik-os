import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { HttpException, Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { and, eq, gt, ne, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { z } from 'zod';
import { canReadClinicalRecord, forbidden, notFound } from '../../core/access/access';
import { AuditWriter, type AuditEvent } from '../../core/audit';
import { CLOCK, type Clock } from '../../core/clock/clock';
import { DATABASE, DatabaseConnection, type DrizzleDatabase } from '../../core/db/database.module';
import {
  branches,
  organizations,
  organizationMembers,
  staffRoleAssignments,
  users,
} from '../../core/db/schema/m1a';
import { doctors, patients } from '../../core/db/schema/m2a';
import { appointments } from '../../core/db/schema/m2c';
import { consultationMessages, patientAccounts, videoSessions } from '../../core/db/schema/m4';
import { withTenantTransaction, type TenantTransaction } from '../../core/db/transaction-context';
import { parseInput } from '../../core/errors/http-validation';
import { DomainEventBus, type DomainEvents } from '../../core/events';
import { logger } from '../../core/logging/logger';
import { cursorTimestamp, readCursor } from '../../core/pagination/cursor';
import type { TenantOperation } from '../../core/tenancy-context/request-transaction';
import { DAILY, type DailyRoom, type VideoProvider } from './daily';
import { chatInput, type ChatPageDto, type VideoVisitDto } from './telehealth.dto';
import {
  activeVideoAppointment,
  activeVideoStatuses,
  requireVideoWindow,
  videoWindow,
} from './video-window';

const revisionKey = randomBytes(32);
type VideoSession = typeof videoSessions.$inferSelect;
type PreparedToken = { session: VideoSession; refusal?: HttpException };
type Role = 'Doctor' | 'Patient';
type Actor = Pick<TenantOperation, 'tx' | 'orgId' | 'userId' | 'roles'>;
type Participant = {
  session: VideoSession;
  appointment: typeof appointments.$inferSelect;
  doctorUserId: string;
  clinic: string;
  branch: string;
  timezone: string;
};

function unavailable(): never {
  throw new HttpException({ code: 'VIDEO_SESSION_UNAVAILABLE' }, 409);
}

function epochSeconds(date: Date) {
  return Math.floor(date.getTime() / 1000);
}

function sameWindow(first: VideoSession, second: VideoSession) {
  return (
    first.providerRoomName === second.providerRoomName &&
    first.opensAt.getTime() === second.opensAt.getTime() &&
    first.closesAt.getTime() === second.closesAt.getTime()
  );
}

function dailyRoom(session: VideoSession, now: Date): DailyRoom {
  const opens = Math.ceil(session.opensAt.getTime() / 1000);
  return {
    name: session.providerRoomName,
    privacy: 'private',
    properties: {
      ...(opens > epochSeconds(now) ? { nbf: opens } : {}),
      exp: epochSeconds(session.closesAt),
      eject_at_room_exp: true,
      enable_recording: false,
      enable_screenshare: false,
      enable_chat: false,
    },
  };
}

@Injectable()
export class TelehealthService implements OnModuleInit {
  constructor(
    @Inject(DATABASE) private readonly database: DatabaseConnection,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(DAILY) private readonly provider: VideoProvider,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(DomainEventBus) private readonly events: DomainEventBus,
  ) {}

  onModuleInit() {
    this.events.subscribe('appointment.booked', async (event, { tx }) => {
      const appointment = await this.activeAppointment(tx, event);
      if (appointment?.visitMode !== 'video') return;
      await tx.insert(videoSessions).values({
        organizationId: event.orgId,
        appointmentId: event.appointmentId,
        providerRoomName: randomUUID().replaceAll('-', ''),
        ...videoWindow(appointment),
      });
    });
    this.events.subscribe('appointment.rescheduled', async (event, { tx, afterCommit }) => {
      const appointment = await this.activeAppointment(tx, event);
      if (!appointment) return;
      if (event.previousVisitMode === 'in_person' && appointment.visitMode === 'in_person') return;
      const match = and(
        eq(videoSessions.organizationId, event.orgId),
        eq(videoSessions.appointmentId, event.appointmentId),
      );
      const [prior] = await tx.select().from(videoSessions).where(match);
      if (appointment.visitMode === 'in_person') {
        if (prior) afterCommit?.(() => this.closeAfterStaffTransition(prior));
        return;
      }
      const window = videoWindow(appointment);
      const now = this.clock.now();
      // Daily has no documented immediate reset for a future nbf. Use a new name when
      // an earlier reschedule opens that window now, retaining the old name for deletion.
      const rotate =
        event.previousVisitMode === 'in_person' ||
        (!!prior && prior.opensAt > now && window.opensAt <= now);
      const [current] = await tx
        .insert(videoSessions)
        .values({
          organizationId: event.orgId,
          appointmentId: event.appointmentId,
          providerRoomName: randomUUID().replaceAll('-', ''),
          ...window,
        })
        .onConflictDoUpdate({
          target: [videoSessions.organizationId, videoSessions.appointmentId],
          set: rotate
            ? {
                ...window,
                providerRoomName: randomUUID().replaceAll('-', ''),
                roomCreationClaimed: false,
                pendingRoomDeletions: sql`array_append(${videoSessions.pendingRoomDeletions}, ${videoSessions.providerRoomName})`,
                status: 'scheduled',
                startedAt: null,
                endedAt: null,
                endedBy: null,
              }
            : window,
        })
        .returning();
      if (prior && prior.providerRoomName !== current.providerRoomName) {
        afterCommit?.(async () => {
          try {
            await this.deletePreviousRooms(current);
          } catch {
            logger.warn({ step: 'delete-room' }, 'Video room deletion deferred');
          }
        });
        return;
      }
      afterCommit?.(async () => {
        try {
          await this.synchronizeRoom(event.orgId, current);
        } catch {
          // Booking state was committed and the next token request will sync the room.
          logger.warn({ step: 'reschedule-room' }, 'Video room synchronization deferred');
        }
      });
    });
    for (const transition of [
      'appointment.cancelled',
      'appointment.no_show',
      'appointment.completed',
    ] as const) {
      this.events.subscribe(
        transition,
        async ({ orgId, appointmentId, visitMode }, { tx, afterCommit }) => {
          if (visitMode !== 'video') return;
          const [session] = await tx
            .select()
            .from(videoSessions)
            .where(
              and(
                eq(videoSessions.organizationId, orgId),
                eq(videoSessions.appointmentId, appointmentId),
              ),
            );
          if (session) afterCommit?.(() => this.closeAfterStaffTransition(session));
        },
      );
    }
  }

  private deleteRoom(session: VideoSession) {
    return this.withRoomLock(session.providerRoomName, () =>
      this.provider.deleteRoom(session.providerRoomName),
    );
  }

  private async closeAfterStaffTransition(session: VideoSession) {
    try {
      await this.deleteRoom(session);
      await this.deletePreviousRooms(session);
    } catch {
      logger.warn({ step: 'delete-room' }, 'Video room deletion deferred');
    }
  }

  private async deletePreviousRooms(session: VideoSession) {
    for (const name of session.pendingRoomDeletions) {
      await this.withRoomLock(name, () => this.provider.deleteRoom(name));
      await withTenantTransaction(this.database.db, { orgId: session.organizationId }, (tx) =>
        tx
          .update(videoSessions)
          .set({
            pendingRoomDeletions: sql`array_remove(${videoSessions.pendingRoomDeletions}, ${name})`,
          })
          .where(
            and(
              eq(videoSessions.organizationId, session.organizationId),
              eq(videoSessions.id, session.id),
            ),
          ),
      );
    }
  }

  // A session-level lock orders the first provider create against deletion. The
  // authorization/claim transaction on this connection ends before any Daily call.
  private async withRoomLock<T>(name: string, operation: (db: DrizzleDatabase) => Promise<T>) {
    const client = await this.database.pool.connect();
    const key = [`video-room:${name}`];
    let discard = false;
    try {
      await client.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', key);
      try {
        return await operation(drizzle(client));
      } finally {
        await client.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', key);
      }
    } catch (error) {
      discard = true;
      throw error;
    } finally {
      client.release(discard);
    }
  }

  private currentRoom(orgId: string, id: string) {
    return withTenantTransaction(this.database.db, { orgId }, async (tx) => {
      const [current] = await tx
        .select({
          session: videoSessions,
          mode: appointments.visitMode,
          status: appointments.status,
          organizationStatus: organizations.status,
        })
        .from(videoSessions)
        .innerJoin(
          appointments,
          and(
            eq(appointments.organizationId, orgId),
            eq(appointments.id, videoSessions.appointmentId),
          ),
        )
        .innerJoin(organizations, eq(organizations.id, orgId))
        .where(and(eq(videoSessions.organizationId, orgId), eq(videoSessions.id, id)));
      if (
        !current ||
        current.organizationStatus !== 'active' ||
        !this.roomEligible(current.session, current.mode, current.status)
      )
        return undefined;
      return current.session;
    });
  }

  private roomEligible(
    session: VideoSession,
    mode: Participant['appointment']['visitMode'],
    status: Participant['appointment']['status'],
  ) {
    return (
      mode === 'video' &&
      session.status !== 'ended' &&
      activeVideoStatuses.some((candidate) => candidate === status) &&
      this.clock.now() < session.closesAt
    );
  }

  // If another transition commits during a provider write, finish with the latest DB state.
  private async synchronizeRoom(orgId: string, target: VideoSession, onlyIfChanged = false) {
    let current = await this.currentRoom(orgId, target.id);
    if (onlyIfChanged && current && sameWindow(target, current)) return;
    while (current && current.providerRoomName === target.providerRoomName) {
      await this.provider.updateRoom(dailyRoom(current, this.clock.now()));
      const latest = await this.currentRoom(orgId, target.id);
      if (latest && sameWindow(current, latest)) return;
      current = latest;
    }
    await this.deleteRoom(target);
  }

  private async activeAppointment(
    tx: TenantTransaction,
    { orgId, appointmentId }: DomainEvents['appointment.booked'],
  ) {
    const [item] = await tx
      .select({
        startsAt: appointments.startsAt,
        endsAt: appointments.endsAt,
        visitMode: appointments.visitMode,
      })
      .from(appointments)
      .where(
        and(
          eq(appointments.organizationId, orgId),
          eq(appointments.id, appointmentId),
          activeVideoAppointment(),
        ),
      );
    return item;
  }

  private selection({ tx, orgId }: Actor, includeInPerson = false) {
    return tx
      .select({
        session: videoSessions,
        appointment: appointments,
        doctorUserId: doctors.userId,
        clinic: organizations.name,
        branch: branches.name,
        timezone: branches.timezone,
      })
      .from(videoSessions)
      .innerJoin(
        appointments,
        and(
          eq(appointments.organizationId, orgId),
          eq(appointments.id, videoSessions.appointmentId),
          includeInPerson ? undefined : eq(appointments.visitMode, 'video'),
        ),
      )
      .innerJoin(
        doctors,
        and(eq(doctors.organizationId, orgId), eq(doctors.id, appointments.doctorId)),
      )
      .innerJoin(
        branches,
        and(eq(branches.organizationId, orgId), eq(branches.id, appointments.branchId)),
      )
      .innerJoin(
        organizations,
        and(eq(organizations.id, orgId), eq(organizations.status, 'active')),
      );
  }

  private link({ orgId, userId }: Actor) {
    return and(
      eq(patientAccounts.organizationId, orgId),
      eq(patientAccounts.patientId, appointments.patientId),
      eq(patientAccounts.userId, userId),
      eq(patients.organizationId, orgId),
      eq(patients.id, appointments.patientId),
      eq(patients.status, 'active'),
      eq(patients.verificationStatus, 'verified'),
    );
  }

  private async participant(
    actor: Actor,
    target: { id: string } | { appointmentId: string },
    role: Role,
    lock = false,
    includeInPerson = false,
  ): Promise<Participant> {
    const selection = this.selection(actor, includeInPerson);
    const filter = and(
      eq(videoSessions.organizationId, actor.orgId),
      'id' in target
        ? eq(videoSessions.id, target.id)
        : eq(videoSessions.appointmentId, target.appointmentId),
    );
    const query =
      role === 'Patient'
        ? selection
            .innerJoin(patientAccounts, eq(patientAccounts.patientId, appointments.patientId))
            .innerJoin(patients, this.link(actor))
            .where(filter)
        : selection.where(filter);
    const [row] = await (lock ? query.for('no key update', { of: videoSessions }) : query);
    if (!row) notFound();
    if (
      role === 'Doctor' &&
      (row.doctorUserId !== actor.userId ||
        !actor.roles.some(
          ({ role, branchId }) => role === 'doctor' && branchId === row.appointment.branchId,
        ))
    )
      forbidden();
    return row;
  }

  private access({ session, appointment }: Participant, now: Date) {
    if (
      session.status === 'ended' ||
      !activeVideoStatuses.some((status) => status === appointment.status)
    )
      unavailable();
    requireVideoWindow(session, now);
  }

  private view(row: Participant, role: Role): VideoVisitDto {
    const { session, appointment, clinic, branch, timezone } = row;
    const now = this.clock.now();
    const active = activeVideoStatuses.some((status) => status === appointment.status);
    let state: VideoVisitDto['state'];
    if (session.status === 'ended' || appointment.status === 'completed') state = 'ended';
    else if (!active) state = 'unavailable';
    else if (now >= session.closesAt) state = 'expired';
    else if (now < session.opensAt) state = 'waiting';
    else state = session.status === 'live' ? 'live' : 'ready';
    return {
      id: session.id,
      organizationId: session.organizationId,
      clinic,
      branch,
      timezone,
      state,
      videoMode: this.provider.mode,
      startsAt: appointment.startsAt,
      opensAt: session.opensAt,
      closesAt: session.closesAt,
      serverNow: now,
      canChat: state === 'ready' || state === 'live',
      canStart: role === 'Doctor' && state === 'ready',
      visitStarted: role === 'Doctor' && ['in_progress', 'completed'].includes(appointment.status),
    };
  }

  async room(actor: Actor, target: { id: string } | { appointmentId: string }, role: Role) {
    return this.view(await this.participant(actor, target, role), role);
  }

  async chartPatient(actor: TenantOperation, id: string) {
    const { appointment } = await this.participant(actor, { id }, 'Doctor');
    const patient = { organizationId: actor.orgId, id: appointment.patientId };
    if (!canReadClinicalRecord(actor, patient)) forbidden();
    return patient.id;
  }

  portal<T>(orgId: string, userId: string, operation: (actor: Actor) => Promise<T>) {
    return withTenantTransaction(this.database.db, { orgId, userId }, (tx) =>
      operation({ tx, orgId, userId, roles: [] }),
    );
  }

  async portalRoom(actor: Actor, id: string, requestId: string, previous?: string) {
    const row = await this.participant(actor, { id }, 'Patient');
    const view = this.view(row, 'Patient');
    // Time advances on every poll. Audit the visit and changes to what the patient can do.
    const revision = createHmac('sha256', revisionKey)
      .update(JSON.stringify({ ...view, serverNow: undefined, user: actor.userId }))
      .digest('hex');
    if (previous !== revision)
      await this.auditFor(actor, row, 'Patient', 'portal.record.read', 'video_session', requestId);
    return { view, revision };
  }

  async portalVisits(userId: string, requestId: string): Promise<VideoVisitDto[]> {
    const links = await withTenantTransaction(this.database.db, { orgId: '', userId }, (tx) =>
      tx
        .select({ orgId: patientAccounts.organizationId })
        .from(patientAccounts)
        .where(eq(patientAccounts.userId, userId)),
    );
    const visits: VideoVisitDto[] = [];
    for (const { orgId } of links) {
      const rows = await this.portal(orgId, userId, async (actor) => {
        const linked = await this.selection(actor)
          .innerJoin(patientAccounts, eq(patientAccounts.patientId, appointments.patientId))
          .innerJoin(patients, this.link(actor))
          .where(
            and(
              eq(videoSessions.organizationId, orgId),
              ne(videoSessions.status, 'ended'),
              gt(videoSessions.closesAt, this.clock.now()),
              activeVideoAppointment(),
            ),
          );
        for (const row of linked)
          await this.auditFor(
            actor,
            row,
            'Patient',
            'portal.record.read',
            'video_session',
            requestId,
          );
        return linked;
      });
      visits.push(...rows.map((row) => this.view(row, 'Patient')));
    }
    return visits.sort((first, second) => first.startsAt.getTime() - second.startsAt.getTime());
  }

  async prepareToken(actor: Actor, id: string, role: Role): Promise<PreparedToken> {
    const row = await this.participant(actor, { id }, role, false, true);
    try {
      if (row.appointment.visitMode !== 'video') notFound();
      this.access(row, this.clock.now());
      return { session: row.session };
    } catch (error) {
      if (
        error instanceof HttpException &&
        !this.roomEligible(row.session, row.appointment.visitMode, row.appointment.status)
      ) {
        return { session: row.session, refusal: error };
      }
      throw error;
    }
  }

  async mint(
    orgId: string,
    userId: string,
    roles: Actor['roles'],
    { session, refusal }: PreparedToken,
    role: Role,
    requestId: string,
  ) {
    await this.deletePreviousRooms(session);
    if (refusal) {
      await this.synchronizeRoom(orgId, session, true);
      throw refusal;
    }
    const room = dailyRoom(session, this.clock.now());
    try {
      await this.provider.ensureRoom({
        ...room,
        provisionMissing: (create, update) =>
          this.withRoomLock(room.name, async (db) => {
            const claimed = await withTenantTransaction(db, { orgId, userId }, async (tx) => {
              const current = await this.participant(
                { tx, orgId, userId, roles },
                { id: session.id },
                role,
                true,
              );
              this.access(current, this.clock.now());
              if (!sameWindow(session, current.session)) unavailable();
              if (current.session.roomCreationClaimed) return false;
              await tx
                .update(videoSessions)
                .set({ roomCreationClaimed: true })
                .where(
                  and(eq(videoSessions.organizationId, orgId), eq(videoSessions.id, session.id)),
                );
              return true;
            });
            if (claimed) await create();
            else if (!(await update())) unavailable();
          }),
      });
      const token = await this.provider.issueToken({
        room_name: room.name,
        exp: room.properties.exp,
        eject_at_token_exp: true,
        is_owner: role === 'Doctor',
        user_name: role,
      });
      await withTenantTransaction(this.database.db, { orgId, userId }, async (tx) => {
        const actor = { tx, orgId, userId, roles };
        const [user] = await tx
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.id, userId), eq(users.status, 'active')));
        if (!user) forbidden();
        if (role === 'Doctor') {
          const assignments = await tx
            .select({ branchId: staffRoleAssignments.branchId })
            .from(staffRoleAssignments)
            .innerJoin(
              organizationMembers,
              and(
                eq(organizationMembers.organizationId, orgId),
                eq(organizationMembers.userId, userId),
                eq(organizationMembers.status, 'active'),
              ),
            )
            .where(
              and(
                eq(staffRoleAssignments.organizationId, orgId),
                eq(staffRoleAssignments.userId, userId),
                eq(staffRoleAssignments.role, 'doctor'),
              ),
            );
          actor.roles = assignments.map(({ branchId }) => ({ branchId, role: 'doctor' }));
        }
        const current = await this.participant(actor, { id: session.id }, role);
        this.access(current, this.clock.now());
        if (!sameWindow(current.session, session)) unavailable();
        if (!current.session.roomCreationClaimed)
          await tx
            .update(videoSessions)
            .set({ roomCreationClaimed: true })
            .where(and(eq(videoSessions.organizationId, orgId), eq(videoSessions.id, session.id)));
        await this.auditFor(actor, current, role, 'video.join', 'video_session', requestId);
      });
      return token;
    } catch (error) {
      try {
        await this.synchronizeRoom(orgId, session, true);
      } catch (reconcileError) {
        await this.synchronizeRoom(orgId, session, true);
        throw reconcileError;
      }
      throw error;
    }
  }

  async end(actor: TenantOperation, id: string, requestId: string) {
    const row = await this.participant(actor, { id }, 'Doctor', true, true);
    actor.afterCommit(async () => {
      await this.deleteRoom(row.session);
      await this.deletePreviousRooms(row.session);
    });
    if (!this.roomEligible(row.session, row.appointment.visitMode, row.appointment.status)) return;
    await actor.tx
      .update(videoSessions)
      .set({ status: 'ended', endedAt: this.clock.now(), endedBy: actor.userId })
      .where(and(eq(videoSessions.organizationId, actor.orgId), eq(videoSessions.id, id)));
    await this.auditFor(actor, row, 'Doctor', 'video.end', 'video_session', requestId);
  }

  private async auditFor(
    actor: Actor,
    row: Participant,
    role: Role,
    action: string,
    resource: string,
    requestId: string,
    outcome: AuditEvent['outcome'] = 'success',
  ) {
    const actorRoles =
      role === 'Doctor'
        ? [...new Set(actor.roles.map((assignment) => assignment.role))]
        : ['patient'];
    const resourceId = row.session.id;
    await this.audit.record(
      {
        organizationId: actor.orgId,
        actorUserId: actor.userId,
        patientId: row.appointment.patientId,
        action,
        outcome,
        actorRoles,
        requestId,
        resourceType: resource,
        resourceId,
        metadata: { resource, resourceId, actorRoles },
      },
      actor.tx,
    );
  }

  async messages(
    actor: Actor,
    id: string,
    role: Role,
    after: unknown,
    portalAuditRequestId?: string,
  ): Promise<{ patientId: string; page: ChatPageDto }> {
    const row = await this.participant(actor, { id }, role);
    if (this.clock.now() < row.session.opensAt)
      throw new HttpException({ code: 'VIDEO_WINDOW_CLOSED' }, 409);
    const cursor = readCursor(after, z.guid());
    const limit = 100;
    const messages = await actor.tx
      .select({
        id: consultationMessages.id,
        body: consultationMessages.body,
        createdAt: consultationMessages.createdAt,
        sender: consultationMessages.senderUserId,
        cursorAt: cursorTimestamp(consultationMessages.createdAt),
      })
      .from(consultationMessages)
      .where(
        and(
          eq(consultationMessages.organizationId, actor.orgId),
          eq(consultationMessages.videoSessionId, id),
          cursor
            ? sql`(${consultationMessages.createdAt}, ${consultationMessages.id}) > (${cursor.at}::timestamptz, ${cursor.id}::uuid)`
            : undefined,
        ),
      )
      .orderBy(consultationMessages.createdAt, consultationMessages.id)
      .limit(limit + 1);
    if (role === 'Patient' && portalAuditRequestId !== undefined && messages.length > 0)
      await this.auditFor(
        actor,
        row,
        role,
        'clinical.read',
        'consultation_messages',
        portalAuditRequestId,
      );
    const page = messages.slice(0, limit);
    const last = page.at(-1);
    return {
      patientId: row.appointment.patientId,
      page: {
        items: page.map(({ id, body, createdAt, sender }) => ({
          id,
          body,
          createdAt,
          mine: sender === actor.userId,
        })),
        nextCursor: last
          ? Buffer.from(JSON.stringify([last.cursorAt, last.id])).toString('base64url')
          : null,
        hasMore: messages.length > limit,
      },
    };
  }

  async send(actor: Actor, id: string, role: Role, input: unknown) {
    const row = await this.participant(actor, { id }, role, true);
    this.access(row, this.clock.now());
    const { body } = parseInput(chatInput, input);
    // The session row lock serializes appends. Keep the cursor increasing even if the DB clock moves back.
    const [message] = await actor.tx
      .insert(consultationMessages)
      .values({
        organizationId: actor.orgId,
        videoSessionId: id,
        senderUserId: actor.userId,
        body,
        createdAt: sql`greatest(clock_timestamp(), (
        select max(created_at) + interval '1 microsecond' from consultation_messages
        where organization_id = ${actor.orgId} and video_session_id = ${id}
      ))`,
      })
      .returning({
        id: consultationMessages.id,
        body: consultationMessages.body,
        createdAt: consultationMessages.createdAt,
      });
    return { ...message, mine: true };
  }
}
