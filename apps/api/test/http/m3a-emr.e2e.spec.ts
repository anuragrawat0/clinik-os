import { randomUUID } from 'node:crypto';
import { INTERCEPTORS_METADATA } from '@nestjs/common/constants';
import { ModulesContainer } from '@nestjs/core';
import pino from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuditWriter } from '../../src/core/audit';
import { DATABASE, type DatabaseConnection } from '../../src/core/db/database.module';
import { logger } from '../../src/core/logging/logger';
import { ClinicalReadInterceptor } from '../../src/core/access/clinical-read.interceptor';
import { organizationA, organizationB } from '../db/harness';
import { collectControllerRoutes } from '../helpers/express-routes';
import { blankSoap, openAndSignVisit } from '../helpers/m3a-visit';
import {
  foreignBranch,
  orgPath,
  pendingPatient,
  primaryBranch,
  secondaryBranch,
  startM2aHttp,
  type M2aHttp,
} from '../helpers/m2a-http';

const phi = {
  first: 'SyntheticM3Firstname',
  last: 'SyntheticM3Lastname',
  dob: '1992-02-21',
  email: 'synthetic-m3-patient@example.test',
  phone: '+12025550987',
  reason: 'm3-private-appointment-reason',
  soap: 'm3-private-soap-observation',
  diagnosis: 'm3-private-diagnosis-display',
  code: '9876543218765',
  allergy: 'm3-private-allergen',
  medication: 'm3-private-drug',
  dose: 'm3-private-dose',
  amend: 'm3-private-amendment-reason',
};

let http: M2aHttp;
let patientId: string;
let appointmentId: string;
let appointment: string;
type Staff = Awaited<ReturnType<M2aHttp['member']>>;
let author: Staff & { doctorId: string };
let colleague: Staff & { doctorId: string };
let owner: Staff;

const org = orgPath();
const noteBody = { ...blankSoap, subjective: phi.soap };
const rxBody = {
  notes: null,
  items: [
    { medicationDisplay: phi.medication, dose: phi.dose },
    { medicationDisplay: 'Synthetic item B' },
  ],
};

async function doctor(branchId: string, orgId = organizationA) {
  const member = await http.member([{ role: 'doctor', branchId }], orgId);
  const {
    rows: [{ id: doctorId }],
  } = await http.harness.adminPool.query<{ id: string }>(
    'INSERT INTO doctors (organization_id, user_id, display_name) VALUES ($1, $2, $3) RETURNING id',
    [orgId, member.id, 'Synthetic M3 Doctor'],
  );
  return { ...member, doctorId };
}

async function seedAppointment(
  patient: string,
  member: typeof author,
  branchId = primaryBranch,
  orgId = organizationA,
) {
  const id = randomUUID();
  await http.harness.adminPool.query(
    `INSERT INTO appointments
     (id, organization_id, branch_id, patient_id, doctor_id, booked_by, booking_channel,
       status, visit_mode, starts_at, ends_at, reason)
     VALUES ($1, $2, $3, $4, $5, $6, 'staff', 'checked_in', 'video',
       now(), now() + interval '30 minutes', $7)`,
    [id, orgId, branchId, patient, member.doctorId, member.id, phi.reason],
  );
  await http.harness.adminPool.query(
    `INSERT INTO video_sessions (organization_id, appointment_id, provider_room_name, opens_at, closes_at)
     SELECT organization_id, id, $3, starts_at - interval '10 minutes', ends_at + interval '30 minutes'
       FROM appointments WHERE organization_id = $1 AND id = $2`,
    [orgId, id, randomUUID().replaceAll('-', '')],
  );
  return id;
}

async function openVisit() {
  const opened = await http.call('post', `${appointment}/encounter`, author.cookie).expect(201);
  const path = `${org}/encounters/${opened.body.id}`;
  return { path, id: opened.body.id as string };
}

async function expectConflict(test: ReturnType<M2aHttp['call']>, code: string) {
  expect((await test.expect(409)).body.code).toBe(code);
}

describe('M3a clinical HTTP workflows', () => {
  beforeAll(async () => {
    http = await startM2aHttp();
  }, 180_000);
  afterAll(async () => {
    await http?.close();
  });
  beforeEach(async () => {
    await http.seed();
    [author, colleague, owner] = await Promise.all([
      doctor(primaryBranch),
      doctor(secondaryBranch),
      http.member([{ role: 'org_owner', branchId: null }]),
    ]);
    patientId = await pendingPatient(http.harness, organizationA, phi.first, phi.last);
    await http.harness.adminPool.query(
      "UPDATE patients SET verification_status = 'verified', verified_at = now(), email = $2, phone = $3 WHERE id = $1",
      [patientId, phi.email, phi.phone],
    );
    appointmentId = await seedAppointment(patientId, author);
    appointment = `${org}/appointments/${appointmentId}`;
  });

  it('completes the full clinical lifecycle and keeps clinical details out of logs and audit metadata', async () => {
    const stream = (logger as unknown as Record<symbol, { write: (s: string) => unknown }>)[
      pino.symbols.streamSym
    ];
    const entries: string[] = [];
    const logging = vi.spyOn(stream, 'write').mockImplementation((line) => {
      entries.push(String(line));
      return true;
    });
    try {
      const visit = await openVisit();
      const workspace = await http.call('get', visit.path, author.cookie).expect(200);
      expect(workspace.body).toMatchObject({
        status: 'open',
        encounterType: 'video',
        canAuthor: true,
      });
      const note = `${visit.path}/soap-note`;
      const firstTag = workspace.body.draft.etag;
      const draft = await http
        .call('patch', note, author.cookie)
        .set('If-Match', firstTag)
        .send(noteBody)
        .expect(200);
      expect(draft.body).toMatchObject({ version: 1, status: 'draft', subjective: phi.soap });
      await expectConflict(
        http.call('patch', note, author.cookie).set('If-Match', firstTag).send(noteBody),
        'VERSION_CONFLICT',
      );
      await expectConflict(
        http.call('post', `${appointment}/complete`, author.cookie),
        'ENCOUNTER_NOT_SIGNED',
      );
      await http
        .call('post', `${note}/sign`, author.cookie)
        .set('If-Match', draft.body.etag)
        .expect(200);
      await expectConflict(
        http.call('patch', note, author.cookie).set('If-Match', draft.body.etag).send(noteBody),
        'NOTE_NOT_DRAFT',
      );

      await http
        .call('post', `${visit.path}/diagnoses`, author.cookie)
        .send({ codeSystem: 'snomed', code: phi.code, display: phi.diagnosis })
        .expect(201);
      await http
        .call('post', `${visit.path}/diagnoses`, author.cookie)
        .send({ codeSystem: 'icd10', code: 'bad code', display: phi.diagnosis })
        .expect(400);
      const allergy = await http
        .call('post', `${org}/patients/${patientId}/allergies`, colleague.cookie)
        .send({ substanceDisplay: phi.allergy })
        .expect(201);
      await http
        .call(
          'patch',
          `${org}/patients/${patientId}/allergies/${allergy.body.id}`,
          colleague.cookie,
        )
        .send({ substanceDisplay: phi.allergy, criticality: 'high' })
        .expect(200);
      const rx = await http
        .call('post', `${visit.path}/prescriptions`, author.cookie)
        .send(rxBody)
        .expect(201);
      expect(rx.body.items).toHaveLength(2);
      await http
        .call('post', `${visit.path}/prescriptions/${rx.body.id}/sign`, author.cookie)
        .expect(200);

      const amended = await http
        .call('post', `${note}/amend`, author.cookie)
        .send({ reason: phi.amend })
        .expect(201);
      expect(amended.body).toMatchObject({
        version: 2,
        status: 'draft',
        subjective: phi.soap,
        amendmentReason: phi.amend,
      });
      const heads = await http.call('get', visit.path, author.cookie).expect(200);
      expect(heads.body.currentNote.version).toBe(1);
      await expectConflict(
        http.call('post', `${visit.path}/close`, author.cookie),
        'ENCOUNTER_NOT_SIGNED',
      );
      await http
        .call('post', `${note}/sign`, author.cookie)
        .set('If-Match', amended.body.etag)
        .expect(200);
      await http.call('post', `${visit.path}/close`, author.cookie).expect(200);
      const completed = await http.call('get', appointment, author.cookie).expect(200);
      expect(completed.body.status).toBe('completed');
      const chart = await http
        .call('get', `${org}/patients/${patientId}/chart`, colleague.cookie)
        .expect(200);
      expect(chart.body).toMatchObject({
        allergies: [{ substanceDisplay: phi.allergy, criticality: 'high' }],
        problems: [{ display: phi.diagnosis, code: phi.code }],
        medications: [
          {
            status: 'active',
            items: [
              { medicationDisplay: phi.medication, dose: phi.dose },
              { medicationDisplay: 'Synthetic item B' },
            ],
          },
        ],
        timeline: [{ id: visit.id, status: 'closed' }],
      });
      const access = await http
        .call('get', `${org}/audit-logs`, owner.cookie)
        .query({ patientId, action: 'clinical.read' })
        .expect(200);
      expect(access.body.items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            actorUserId: colleague.id,
            action: 'clinical.read',
            resourceType: 'chart',
          }),
        ]),
      );
      const { rows } = await http.harness.adminPool.query(
        'SELECT action, metadata, patient_id FROM audit_logs WHERE patient_id = $1',
        [patientId],
      );
      expect(rows).toEqual(
        expect.arrayContaining([expect.objectContaining({ action: 'encounter.close' })]),
      );
      const { rows: outbound } = await http.harness.adminPool.query(
        'SELECT payload, last_error FROM notifications',
      );
      expect(entries.length).toBeGreaterThan(10);
      for (const sentinel of Object.values(phi)) {
        expect(entries.join('')).not.toContain(sentinel);
        expect(JSON.stringify(rows)).not.toContain(sentinel);
        expect(JSON.stringify(outbound)).not.toContain(sentinel);
      }
    } finally {
      logging.mockRestore();
    }
  });

  it('requires a signed encounter for appointment completion and rolls back a denied completion', async () => {
    await expectConflict(
      http.call('post', `${appointment}/complete`, author.cookie),
      'ENCOUNTER_NOT_SIGNED',
    );
    await openAndSignVisit(http.call, appointment, author.cookie);
    await http.call('post', `${appointment}/complete`, author.cookie).expect(200);
  });

  it('rejects pending patients and serializes concurrent encounter opens', async () => {
    await http.harness.adminPool.query(
      "UPDATE patients SET verification_status = 'pending', verified_at = NULL WHERE id = $1",
      [patientId],
    );
    const pending = await http.call('post', `${appointment}/encounter`, author.cookie).expect(422);
    expect(pending.body.code).toBe('PATIENT_NOT_VERIFIED');
    const unchanged = await http.call('get', appointment, author.cookie).expect(200);
    expect(unchanged.body.status).toBe('checked_in');
    await http.harness.adminPool.query(
      "UPDATE patients SET verification_status = 'verified', verified_at = now() WHERE id = $1",
      [patientId],
    );
    const outcomes = await Promise.all([
      http.call('post', `${appointment}/encounter`, author.cookie),
      http.call('post', `${appointment}/encounter`, author.cookie),
    ]);
    expect(outcomes.map((attempt) => attempt.status).sort()).toEqual([201, 409]);
    expect(outcomes.find((attempt) => attempt.status === 409)?.body.code).toBe(
      'ENCOUNTER_ALREADY_EXISTS',
    );
  });

  it('rejects every illegal prescription transition and preserves unsigned draft cancellation', async () => {
    const { path } = await openVisit();
    const cases = [
      { status: 'draft', signed: false, illegal: ['complete'] },
      { status: 'active', signed: true, illegal: ['sign'] },
      { status: 'cancelled', signed: false, illegal: ['sign', 'cancel', 'complete'] },
      { status: 'completed', signed: true, illegal: ['sign', 'cancel', 'complete'] },
      { status: 'entered_in_error', signed: true, illegal: ['sign', 'cancel', 'complete'] },
    ];
    const visit = await http.call('get', path, author.cookie).expect(200);
    for (const { status, signed, illegal } of cases) {
      const id = randomUUID();
      await http.harness.adminPool.query(
        `INSERT INTO prescriptions (id, organization_id, encounter_id, patient_id, prescriber_doctor_id, status, signed_at)
         VALUES ($1,$2,$3,$4,$5,$6,CASE WHEN $7 THEN now() END)`,
        [id, organizationA, visit.body.id, patientId, author.doctorId, status, signed],
      );
      for (const transition of illegal) {
        await expectConflict(
          http.call('post', `${path}/prescriptions/${id}/${transition}`, author.cookie),
          'INVALID_TRANSITION',
        );
      }
    }
    const draft = await http
      .call('post', `${path}/prescriptions`, author.cookie)
      .send(rxBody)
      .expect(201);
    const cancelled = await http
      .call('post', `${path}/prescriptions/${draft.body.id}/cancel`, author.cookie)
      .expect(200);
    expect(cancelled.body).toMatchObject({ status: 'cancelled', signedAt: null });
  });

  it('vetoes role removal while an encounter is open', async () => {
    await openVisit();
    // Without an in-progress appointment or future scheduling work, only the encounter can veto.
    await http.harness.adminPool.query(
      "UPDATE appointments SET status = 'completed' WHERE id = $1",
      [appointmentId],
    );
    await expectConflict(
      http.call('delete', `${org}/members/${author.id}`, owner.cookie),
      'DOCTOR_HAS_SCHEDULE',
    );
    const roles = await http.harness.adminPool.query(
      'SELECT role FROM staff_role_assignments WHERE user_id = $1',
      [author.id],
    );
    expect(roles.rows).toEqual([{ role: 'doctor' }]);
  });

  it('denies authorship to another doctor even with organization-wide read access', async () => {
    const visit = await openVisit();
    const readable = await http.call('get', visit.path, colleague.cookie).expect(200);
    expect(readable.body.canAuthor).toBe(false);
    await http
      .call('patch', `${visit.path}/soap-note`, colleague.cookie)
      .set('If-Match', readable.body.draft.etag)
      .send(noteBody)
      .expect(403);
    await http
      .call('post', `${visit.path}/prescriptions`, colleague.cookie)
      .send(rxBody)
      .expect(403);
    await http
      .call('post', `${visit.path}/diagnoses`, colleague.cookie)
      .send({ codeSystem: 'icd10', code: 'I10', display: phi.diagnosis })
      .expect(403);
  });

  it('returns 404 for cross-tenant records and hides EMR routes from platform administrators', async () => {
    const visit = await openVisit();
    const foreign = await doctor(foreignBranch, organizationB);
    const foreignPatient = await pendingPatient(http.harness, organizationB);
    await http.call('get', `${org}/patients/${foreignPatient}/chart`, author.cookie).expect(404);
    await http
      .call('get', visit.path.replace(org, orgPath(organizationB)), foreign.cookie)
      .expect(404);
    await http.call('get', visit.path, foreign.cookie).expect(404);
    const platform = await http.member([], organizationA, true);
    await http.call('get', visit.path, platform.cookie).expect(404);
    for (const role of ['org_owner', 'org_admin', 'branch_manager', 'receptionist'] as const) {
      const actor =
        role === 'org_owner'
          ? owner
          : await http.member([
              {
                role,
                branchId: role === 'org_admin' ? null : primaryBranch,
              },
            ]);
      await http.call('get', `${org}/patients/${patientId}/chart`, actor.cookie).expect(403);
      await http.call('get', visit.path, actor.cookie).expect(403);
    }
  });

  it('enumerates EMR GET handlers and audits every response in the request transaction', async () => {
    const visit = await openVisit();
    const { EmrModule } = await import('../../src/modules/emr');
    const modules = http.app.get(ModulesContainer);
    const emr = [...modules.values()].find(({ metatype }) => metatype === EmrModule);
    expect(emr).toBeDefined();
    const controllers = new Set(emr?.controllers.keys());
    const routes = collectControllerRoutes(http.app).filter(
      ({ method, controller }) => method === 'GET' && controllers.has(controller),
    );
    expect(routes).toHaveLength(10);
    for (const { controller, path } of routes) {
      expect(Reflect.getMetadata(INTERCEPTORS_METADATA, controller), path).toContain(
        ClinicalReadInterceptor,
      );
      const id = path.includes('/appointments/')
        ? appointmentId
        : path.includes('/patients/')
          ? patientId
          : visit.id;
      await http
        .call(
          'get',
          path.replace(':orgId', organizationA).replace(':id', id),
          path.endsWith('/my-open-visits') ? author.cookie : colleague.cookie,
        )
        .expect(200);
    }
    const rows = await http.harness.adminPool.query(
      "SELECT patient_id, metadata, resource_type, resource_id FROM audit_logs WHERE action = 'clinical.read' ORDER BY id",
    );
    expect(rows.rows).toHaveLength(routes.length);
    for (const row of rows.rows) {
      expect(row.patient_id).toBe(patientId);
      expect(row.metadata).toEqual({
        resource: row.resource_type,
        resourceId: row.resource_id,
        actorRoles: ['doctor'],
      });
    }
  });

  it('fails closed when clinical read audit cannot be written', async () => {
    const audit = vi
      .spyOn(http.app.get(AuditWriter), 'record')
      .mockRejectedValueOnce(new Error(phi.soap));
    try {
      const response = await http
        .call('get', `${org}/patients/${patientId}/chart`, colleague.cookie)
        .expect(500);
      expect(response.body).not.toHaveProperty('allergies');
      expect(JSON.stringify(response.body)).not.toContain(phi.soap);
      expect(audit.mock.calls[0][1]).toBeDefined();
    } finally {
      audit.mockRestore();
    }
  });

  it('resolves a diagnosis and keeps the resolved row on the chart', async () => {
    const visit = await openAndSignVisit(http.call, appointment, author.cookie);
    const diagnosis = await http
      .call('post', `${visit.path}/diagnoses`, author.cookie)
      .send({ codeSystem: 'icd10', code: 'I10', display: phi.diagnosis })
      .expect(201);
    await http.call('post', `${visit.path}/close`, author.cookie).expect(200);
    const update = `${visit.path}/diagnoses/${diagnosis.body.id}`;
    const chart = `${org}/patients/${patientId}/chart`;
    await http
      .call('patch', update, author.cookie)
      .send({ clinicalStatus: 'resolved', abatementDate: '2026-12-10' })
      .expect(200)
      .expect(({ body }) =>
        expect(body).toMatchObject({ clinicalStatus: 'resolved', abatementDate: '2026-12-10' }),
      );
    await http
      .call('get', chart, author.cookie)
      .expect(200)
      .expect(({ body }) =>
        expect(body.problems).toMatchObject([{ clinicalStatus: 'resolved', canCorrect: true }]),
      );
    await http
      .call('get', chart, colleague.cookie)
      .expect(200)
      .expect(({ body }) =>
        expect(body.problems).toMatchObject([{ clinicalStatus: 'resolved', canCorrect: false }]),
      );
  });

  it('requires a reason code and removes diagnoses entered in error from the chart', async () => {
    const visit = await openVisit();
    const create = () =>
      http
        .call('post', `${visit.path}/diagnoses`, author.cookie)
        .send({ codeSystem: 'snomed', code: phi.code, display: phi.diagnosis })
        .expect(201);
    const diagnosis = await create();
    const update = `${visit.path}/diagnoses/${diagnosis.body.id}`;
    await http
      .call('patch', update, author.cookie)
      .send({ verificationStatus: 'entered_in_error' })
      .expect(400);
    await http
      .call('patch', update, author.cookie)
      .send({ verificationStatus: 'entered_in_error', reasonCode: phi.diagnosis })
      .expect(400);
    await http
      .call('patch', update, author.cookie)
      .send({ verificationStatus: 'entered_in_error', reasonCode: 'incorrect_diagnosis' })
      .expect(200)
      .expect(({ body }) => expect(body.verificationStatus).toBe('entered_in_error'));
    const chart = await http
      .call('get', `${org}/patients/${patientId}/chart`, author.cookie)
      .expect(200);
    expect(chart.body.problems).toEqual([]);
    const history = await http.call('get', `${visit.path}/diagnoses`, author.cookie).expect(200);
    expect(history.body).toMatchObject([
      { id: diagnosis.body.id, verificationStatus: 'entered_in_error' },
    ]);
    const { rows } = await http.harness.adminPool.query(
      "SELECT patient_id, metadata, changed_fields FROM audit_logs WHERE action = 'diagnosis.update'",
    );
    expect(rows).toEqual([
      {
        patient_id: patientId,
        metadata: { reasonCode: 'incorrect_diagnosis' },
        changed_fields: ['verificationStatus'],
      },
    ]);
    const second = await create();
    const secondUpdate = `${visit.path}/diagnoses/${second.body.id}`;
    await http
      .call('patch', secondUpdate, author.cookie)
      .send({ clinicalStatus: 'resolved' })
      .expect(200);
    await http
      .call('patch', secondUpdate, author.cookie)
      .send({ verificationStatus: 'entered_in_error', reasonCode: 'duplicate' })
      .expect(200);
  });

  it('refuses illegal diagnosis transitions, including a second resolve', async () => {
    const visit = await openVisit();
    const diagnosis = await http
      .call('post', `${visit.path}/diagnoses`, author.cookie)
      .send({ codeSystem: 'icd10', code: 'I10', display: phi.diagnosis })
      .expect(201);
    const update = `${visit.path}/diagnoses/${diagnosis.body.id}`;
    const patch = (input: object) => http.call('patch', update, author.cookie).send(input);
    for (const invalid of [
      {},
      { clinicalStatus: 'inactive' },
      { clinicalStatus: 'recurrence' },
      { clinicalStatus: 'remission' },
      { verificationStatus: 'provisional' },
      { verificationStatus: 'refuted' },
      { clinicalStatus: 'resolved', verificationStatus: 'confirmed' },
      { verificationStatus: 'entered_in_error', reasonCode: 'other', abatementDate: '2026-12-01' },
    ]) {
      await expectConflict(patch(invalid), 'INVALID_TRANSITION');
    }
    await patch({ clinicalStatus: 'resolved' }).expect(200);
    await expectConflict(patch({ clinicalStatus: 'resolved' }), 'INVALID_TRANSITION');
    await patch({ verificationStatus: 'entered_in_error', reasonCode: 'duplicate' }).expect(200);
    await expectConflict(patch({ clinicalStatus: 'resolved' }), 'INVALID_TRANSITION');
    await expectConflict(
      patch({ verificationStatus: 'entered_in_error', reasonCode: 'other' }),
      'INVALID_TRANSITION',
    );
  });

  it('denies diagnosis correction to a colleague and hides cross-tenant diagnoses', async () => {
    const visit = await openVisit();
    const diagnosis = await http
      .call('post', `${visit.path}/diagnoses`, author.cookie)
      .send({ codeSystem: 'icd10', code: 'I10', display: phi.diagnosis })
      .expect(201);
    const path = `${visit.path}/diagnoses/${diagnosis.body.id}`;
    const foreignAuthor = await doctor(foreignBranch, organizationB);
    const foreignPatient = await pendingPatient(http.harness, organizationB);
    await http.harness.adminPool.query(
      "UPDATE patients SET verification_status = 'verified', verified_at = now() WHERE id = $1",
      [foreignPatient],
    );
    const foreignAppointment = await seedAppointment(
      foreignPatient,
      foreignAuthor,
      foreignBranch,
      organizationB,
    );
    const foreignOrg = orgPath(organizationB);
    const foreignVisit = await http
      .call(
        'post',
        `${foreignOrg}/appointments/${foreignAppointment}/encounter`,
        foreignAuthor.cookie,
      )
      .expect(201);
    const foreignPath = `${foreignOrg}/encounters/${foreignVisit.body.id}/diagnoses`;
    const foreignDiagnosis = await http
      .call('post', foreignPath, foreignAuthor.cookie)
      .send({ codeSystem: 'icd10', code: 'I10', display: phi.diagnosis })
      .expect(201);
    const body = { clinicalStatus: 'resolved' };
    await http.call('patch', path, colleague.cookie).send(body).expect(403);
    await http.call('patch', path, foreignAuthor.cookie).send(body).expect(404);
    await http
      .call('patch', `${visit.path}/diagnoses/${foreignDiagnosis.body.id}`, author.cookie)
      .send(body)
      .expect(404);
  });

  it('audits every denied clinical read after rollback with only one connection held at a time', async () => {
    const visit = await openVisit();
    const { pool } = http.app.get<DatabaseConnection>(DATABASE);
    const audit = http.app.get(AuditWriter);
    const record = audit.record.bind(audit);
    let held = 0;
    let peak = 0;
    const acquire = () => {
      peak = Math.max(peak, ++held);
    };
    const release = () => {
      held--;
    };
    const checkedOut: number[] = [];
    const recorded = vi.spyOn(audit, 'record').mockImplementation(async (event, tx) => {
      if (event.action === 'clinical.read.denied') {
        checkedOut.push(held);
        expect(tx).toBeUndefined();
      }
      await record(event, tx);
    });
    pool.on('acquire', acquire);
    pool.on('release', release);
    try {
      const attempts = [
        [`${appointment}/encounter`, 'encounter', appointmentId],
        [visit.path, 'encounter', visit.id],
        [`${visit.path}/soap-notes`, 'soap_note', visit.id],
        [`${visit.path}/diagnoses`, 'diagnosis', visit.id],
        [`${visit.path}/prescriptions`, 'prescription', visit.id],
        [`${org}/patients/${patientId}/chart`, 'chart', patientId],
      ];
      for (const [path] of attempts) await http.call('get', path, owner.cookie).expect(403);
      const { rows } = await http.harness.adminPool.query(
        "SELECT patient_id, actor_roles, outcome, metadata FROM audit_logs WHERE action = 'clinical.read.denied' ORDER BY id",
      );
      expect(rows).toEqual(
        attempts.map(([, resource, resourceId]) => ({
          patient_id: patientId,
          actor_roles: ['org_owner'],
          outcome: 'denied',
          metadata: { resource, resourceId, actorRoles: ['org_owner'] },
        })),
      );
      expect(checkedOut).toEqual(attempts.map(() => 0));
      expect(peak).toBe(1);
      expect(held).toBe(0);
    } finally {
      pool.off('acquire', acquire);
      pool.off('release', release);
      recorded.mockRestore();
    }
  });

  it('audits an unavailable patient in a refused read without linking a foreign patient', async () => {
    const foreignPatient = await pendingPatient(http.harness, organizationB);
    await http.call('get', `${org}/patients/${foreignPatient}/chart`, owner.cookie).expect(403);
    const { rows } = await http.harness.adminPool.query(
      "SELECT patient_id, resource_id FROM audit_logs WHERE action = 'clinical.read.denied'",
    );
    expect(rows).toEqual([{ patient_id: null, resource_id: foreignPatient }]);
  });

  it('returns a sanitized 503 when the denial audit fails', async () => {
    const audit = vi
      .spyOn(http.app.get(AuditWriter), 'record')
      .mockRejectedValueOnce(new Error(phi.soap));
    try {
      const response = await http
        .call('get', `${org}/patients/${patientId}/chart`, owner.cookie)
        .expect(503);
      expect(response.body.code).toBe('SERVICE_UNAVAILABLE');
      expect(JSON.stringify(response.body)).not.toContain(phi.soap);
      expect(audit.mock.calls[0][0]).toMatchObject({ action: 'clinical.read.denied' });
    } finally {
      audit.mockRestore();
    }
  });
});
