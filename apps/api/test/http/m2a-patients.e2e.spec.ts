import pino from 'pino';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { logger } from '../../src/core/logging/logger';
import { organizationA, organizationB } from '../db/harness';
import { FakeClock } from '../helpers/fake-clock';
import {
  foreignBranch,
  orgPath,
  pendingPatient,
  primaryBranch,
  startM2aHttp,
  type Assignment,
  type M2aHttp,
} from '../helpers/m2a-http';

const owner: Assignment = { role: 'org_owner', branchId: null };
const doctor: Assignment = { role: 'doctor', branchId: primaryBranch };
const receptionist: Assignment = { role: 'receptionist', branchId: primaryBranch };
const path = `${orgPath()}/patients`;
const fixture = {
  firstName: 'Amandine',
  lastName: 'Snowflower',
  dateOfBirth: '1991-07-13',
  email: 'snowflower-fixture@example.test',
  phone: '+19871234567',
};

describe('M2a patient registry and insurance', () => {
  let http: M2aHttp;
  const clock = new FakeClock();
  beforeAll(async () => {
    http = await startM2aHttp(clock);
  }, 180_000);
  beforeEach(async () => {
    clock.set(new Date());
    await http.seed();
  });
  afterAll(async () => {
    await http?.close();
  });

  it.each([
    ['name', { firstName: 'Amandine', lastName: 'Snowflower' }],
    ['email', { email: 'Snowflower-Fixture@Example.TEST' }],
    ['phone', { phone: fixture.phone }],
  ] as const)('matches on DOB and %s only', async (reason, matching) => {
    const staff = await http.member([receptionist]);
    const first = await http.call('post', path, staff.cookie).send(fixture).expect(201);
    const newPatient = {
      firstName: 'Rodrigo',
      lastName: 'Sable',
      dateOfBirth: fixture.dateOfBirth,
      ...matching,
    };
    const warning = await http.call('post', path, staff.cookie).send(newPatient).expect(409);
    expect(warning.body).toMatchObject({
      code: 'POSSIBLE_DUPLICATE',
      detail: 'The request could not be completed.',
      truncated: false,
      matches: [
        {
          id: first.body.id,
          mrn: first.body.mrn,
          firstName: fixture.firstName,
          lastName: fixture.lastName,
          dateOfBirth: fixture.dateOfBirth,
          status: 'active',
          reasons: [reason],
        },
      ],
    });
    expect(Object.keys(warning.body.matches[0]).sort()).toEqual([
      'dateOfBirth',
      'firstName',
      'id',
      'lastName',
      'mrn',
      'reasons',
      'status',
    ]);
    await http
      .call('post', path, staff.cookie)
      .send({ ...newPatient, dateOfBirth: '1992-07-13' })
      .expect(201);
  });

  it('isolates duplicates by organization and audits explicit acknowledgement with IDs', async () => {
    const staff = await http.member([owner]);
    const foreignStaff = await http.member([owner], organizationB);
    const foreign = await http
      .call('post', `${orgPath(organizationB)}/patients`, foreignStaff.cookie)
      .send(fixture)
      .expect(201);
    const first = await http.call('post', path, staff.cookie).send(fixture).expect(201);
    const second = await http
      .call('post', path, staff.cookie)
      .send({ ...fixture, acknowledgeDuplicates: true })
      .expect(201);
    expect(first.body).toMatchObject({
      email: fixture.email,
      sourceSystem: 'manual',
      verificationStatus: 'verified',
    });
    const mrns = [foreign.body.mrn, first.body.mrn, second.body.mrn];
    expect(new Set(mrns).size).toBe(3);
    expect(mrns.every((mrn) => /^MRN-\d{6}$/.test(mrn))).toBe(true);
    const duplicates = await http
      .call('get', `${path}/${second.body.id}/possible-duplicates`, staff.cookie)
      .expect(200);
    expect(duplicates.body).toMatchObject({
      items: [{ id: first.body.id, reasons: ['name', 'email', 'phone'] }],
      nextCursor: null,
      truncated: false,
    });
    const { rows } = await http.harness.adminPool.query(
      "SELECT organization_id, resource_id, metadata FROM audit_logs WHERE action = 'patient.duplicate_acknowledged'",
    );
    expect(rows).toEqual([
      {
        organization_id: organizationA,
        resource_id: second.body.id,
        metadata: { patientIds: [first.body.id] },
      },
    ]);
    const search = await http
      .call('post', `${path}/search`, staff.cookie)
      .send({ q: first.body.mrn })
      .expect(200);
    expect(search.body.items.map(({ id }: { id: string }) => id)).toEqual([first.body.id]);
    const page = await http
      .call('post', `${path}/search`, staff.cookie)
      .send({ q: 'Snowflwer', dob: fixture.dateOfBirth, limit: 1 })
      .expect(200);
    expect(page.body.items).toHaveLength(1);
    expect(page.body.nextCursor).toEqual(expect.any(String));
    const next = await http
      .call('post', `${path}/search`, staff.cookie)
      .send({ q: 'Snowflwer', limit: 1, cursor: page.body.nextCursor })
      .expect(200);
    expect(new Set([page.body.items[0].id, next.body.items[0].id])).toEqual(
      new Set([first.body.id, second.body.id]),
    );
    expect(next.body.nextCursor).toBeNull();
  });

  it('enforces verify and admin access, including users with two staff roles', async () => {
    const doctorOnly = await http.member([doctor]);
    const desk = await http.member([receptionist]);
    const both = await http.member([doctor, receptionist]);
    const admin = await http.member([], organizationA, true);
    const target = await pendingPatient(http.harness);
    const other = await pendingPatient(http.harness);
    await http.call('post', `${path}/${target}/verify`, doctorOnly.cookie).expect(403);
    await http.call('post', `${path}/${target}/verify`, desk.cookie).expect(200);
    await http.call('post', `${path}/${other}/verify`, both.cookie).expect(200);
    for (const [method, relative] of [
      ['post', '/search'],
      ['post', ''],
      ['get', `/${target}`],
      ['patch', `/${target}`],
      ['get', `/${target}/possible-duplicates`],
      ['post', `/${target}/mark-duplicate`],
      ['post', `/${target}/verify`],
      ['post', `/${target}/deactivate`],
    ] as const) {
      const result = await http.call(method, path + relative, admin.cookie).expect(404);
      expect(result.body.code).toBe('NOT_FOUND');
    }
  });

  it('changes only the marked patient and audits the existing ID and reason code', async () => {
    const staff = await http.member([receptionist]);
    const target = await pendingPatient(http.harness);
    const existing = await pendingPatient(http.harness);
    const foreignPatient = await pendingPatient(http.harness, organizationB);
    const rows = async () =>
      (await http.harness.adminPool.query('SELECT * FROM patients ORDER BY id')).rows;
    const before = await rows();
    const mark = (existingPatientId: string) =>
      http
        .call('post', `${path}/${target}/mark-duplicate`, staff.cookie)
        .send({ existingPatientId });
    await mark(foreignPatient).expect(404);
    await mark(target).expect(422);
    await mark(existing).expect(200);
    const after = await rows();
    expect(after).toHaveLength(before.length);
    expect(after.filter(({ id }) => id !== target)).toEqual(
      before.filter(({ id }) => id !== target),
    );
    expect(after.find(({ id }) => id === target)).toEqual({
      ...before.find(({ id }) => id === target),
      status: 'inactive',
      updated_at: expect.any(Date),
    });
    const { rows: audit } = await http.harness.adminPool.query(
      "SELECT resource_id, changed_fields, metadata FROM audit_logs WHERE action='patient.marked_duplicate'",
    );
    expect(audit).toEqual([
      {
        resource_id: target,
        changed_fields: ['status'],
        metadata: { existingPatientId: existing, reasonCode: 'duplicate_of_existing' },
      },
    ]);
  });

  it('serializes verification against duplicate marking of the same patient', async () => {
    const staff = await http.member([receptionist]);
    const target = await pendingPatient(http.harness);
    const existingPatientId = await pendingPatient(http.harness);
    const results = await Promise.all([
      http.call('post', `${path}/${target}/verify`, staff.cookie),
      http
        .call('post', `${path}/${target}/mark-duplicate`, staff.cookie)
        .send({ existingPatientId }),
    ]);
    expect(results.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(results.find(({ status }) => status === 409)?.body.code).toBe('PATIENT_STATE_CHANGED');
    const {
      rows: [state],
    } = await http.harness.adminPool.query(
      'SELECT status, verification_status FROM patients WHERE id=$1',
      [target],
    );
    expect(state).toEqual(
      results[0].status === 200
        ? { status: 'active', verification_status: 'verified' }
        : { status: 'inactive', verification_status: 'pending' },
    );
  });

  it('keeps demographics out of actual pino output and problem details', async () => {
    const staff = await http.member([owner]);
    const captured: string[] = [];
    const stream = (logger as unknown as Record<symbol, { write: (chunk: string) => number }>)[
      pino.symbols.streamSym
    ];
    const write = vi.spyOn(stream, 'write').mockImplementation((data) => captured.push(data));
    const update = {
      firstName: 'Mariposa-Private',
      email: 'private-mariposa@example.test',
      phone: '+17771234569',
    };
    try {
      const created = await http.call('post', path, staff.cookie).send(fixture).expect(201);
      await http
        .call('post', `${path}/search`, staff.cookie)
        .send({ q: fixture.lastName, dob: fixture.dateOfBirth })
        .expect(200);
      await http.call('patch', `${path}/${created.body.id}`, staff.cookie).send(update).expect(200);
      const invalid = await http
        .call('patch', `${path}/${fixture.email}`, staff.cookie)
        .send(update)
        .expect(404);
      expect(invalid.text).not.toContain(fixture.email);
      expect(captured.some((line) => line.includes('request completed'))).toBe(true);
      const { rows } = await http.harness.adminPool.query(
        'SELECT metadata, changed_fields FROM audit_logs',
      );
      const output = captured.join('') + JSON.stringify(rows);
      for (const value of [...Object.values(fixture), ...Object.values(update)])
        expect(output).not.toContain(value);
    } finally {
      write.mockRestore();
    }
  });

  it('partitions policy access and enforces dates and a single active primary', async () => {
    const staff = await http.member([receptionist]);
    const clinician = await http.member([doctor]);
    const target = await pendingPatient(http.harness);
    const policies = `${path}/${target}/insurance-policies`;
    const data = {
      payerName: 'Example Payer',
      memberId: 'SYNTHETIC',
      isPrimary: true,
      validFrom: '2020-02-01',
    };
    await http.call('post', policies, clinician.cookie).send(data).expect(403);
    await http
      .call('post', policies, staff.cookie)
      .send({ ...data, validTo: '2019-01-01' })
      .expect(422);
    const simultaneous = await Promise.all([
      http.call('post', policies, staff.cookie).send(data),
      http.call('post', policies, staff.cookie).send(data),
    ]);
    expect(simultaneous.map(({ status }) => status).sort()).toEqual([201, 409]);
    expect(simultaneous.find(({ status }) => status === 409)?.body.code).toBe(
      'PRIMARY_POLICY_EXISTS',
    );
    const [primary] = (await http.call('get', policies, clinician.cookie).expect(200)).body.items;
    const policy = `${orgPath()}/insurance-policies/${primary.id}`;
    await http.call('patch', policy, staff.cookie).send({ validTo: '2019-01-01' }).expect(422);
    const second = await http
      .call('post', policies, staff.cookie)
      .send({ ...data, status: 'inactive' })
      .expect(201);
    const secondPolicy = `${orgPath()}/insurance-policies/${second.body.id}`;
    expect(
      (await http.call('patch', secondPolicy, staff.cookie).send({ status: 'active' }).expect(409))
        .body.code,
    ).toBe('PRIMARY_POLICY_EXISTS');
    await http.call('patch', policy, staff.cookie).send({ status: 'inactive' }).expect(200);
    await http.call('patch', secondPolicy, staff.cookie).send({ status: 'active' }).expect(200);
    const { rows } = await http.harness.adminPool.query(
      "SELECT action FROM audit_logs WHERE resource_type='insurance_policy' ORDER BY id",
    );
    expect(rows.map(({ action }) => action)).toEqual([
      'insurance_policy.created',
      'insurance_policy.created',
      'insurance_policy.updated',
      'insurance_policy.updated',
    ]);
  });

  it('does not match on date of birth alone', async () => {
    const staff = await http.member([receptionist]);
    const first = await http.call('post', path, staff.cookie).send(fixture).expect(201);
    const different = await http
      .call('post', path, staff.cookie)
      .send({
        firstName: 'Different',
        lastName: 'Person',
        dateOfBirth: fixture.dateOfBirth,
        email: 'different-person@example.test',
        phone: '+19870000001',
      })
      .expect(201);
    expect(different.body.id).not.toBe(first.body.id);
  });

  it('keeps an inactive record as a duplicate candidate', async () => {
    const ownerMember = await http.member([owner]);
    const staff = await http.member([receptionist]);
    const first = await http.call('post', path, staff.cookie).send(fixture).expect(201);
    await http
      .call('post', `${path}/${first.body.id}/deactivate`, ownerMember.cookie)
      .send({ reasonCode: 'registered_in_error' })
      .expect(200);
    const warning = await http.call('post', path, staff.cookie).send(fixture).expect(409);
    expect(warning.body.code).toBe('POSSIBLE_DUPLICATE');
    expect(warning.body.matches).toMatchObject([
      { id: first.body.id, reasons: ['name', 'email', 'phone'], status: 'inactive' },
    ]);
  });

  it('returns an inactive candidate with its status in the possible-duplicates list', async () => {
    const staff = await http.member([owner]);
    const first = await http.call('post', path, staff.cookie).send(fixture).expect(201);
    const second = await http
      .call('post', path, staff.cookie)
      .send({ ...fixture, acknowledgeDuplicates: true })
      .expect(201);
    await http
      .call('post', `${path}/${first.body.id}/deactivate`, staff.cookie)
      .send({ reasonCode: 'duplicate_of_existing', existingPatientId: second.body.id })
      .expect(200);
    const { body } = await http
      .call('get', `${path}/${second.body.id}/possible-duplicates`, staff.cookie)
      .expect(200);
    expect(body).toEqual({
      items: [
        {
          id: first.body.id,
          mrn: first.body.mrn,
          firstName: fixture.firstName,
          lastName: fixture.lastName,
          dateOfBirth: fixture.dateOfBirth,
          reasons: ['name', 'email', 'phone'],
          status: 'inactive',
        },
      ],
      nextCursor: null,
      truncated: false,
    });
  });

  it('bounds DOB on create, patch and search by the organization calendar date', async () => {
    await http.harness.adminPool.query(
      "UPDATE organizations SET default_timezone = 'Asia/Kolkata' WHERE id = $1",
      [organizationA],
    );
    clock.set(new Date('2026-11-29T19:30:00Z'));
    const kolkata = await http.member([owner]);
    const utc = await http.member([owner], organizationB);
    const today = '2026-11-30';
    const tomorrow = '2026-12-01';
    const rejected = await http
      .call('post', path, kolkata.cookie)
      .send({ ...fixture, dateOfBirth: tomorrow })
      .expect(400);
    expect(rejected.body.code).toBe('INVALID_REQUEST');
    const created = await http
      .call('post', path, kolkata.cookie)
      .send({ ...fixture, dateOfBirth: today })
      .expect(201);
    expect(created.body.dateOfBirth).toBe(today);
    const patientPath = `${path}/${created.body.id}`;
    await http
      .call('patch', patientPath, kolkata.cookie)
      .send({ dateOfBirth: tomorrow })
      .expect(400);
    await http.call('patch', patientPath, kolkata.cookie).send({ dateOfBirth: today }).expect(200);
    await http.call('post', `${path}/search`, kolkata.cookie).send({ dob: tomorrow }).expect(400);
    const search = await http
      .call('post', `${path}/search`, kolkata.cookie)
      .send({ dob: today })
      .expect(200);
    expect(search.body.items.map(({ id }: { id: string }) => id)).toEqual([created.body.id]);
    const utcPatients = `${orgPath(organizationB)}/patients`;
    await http
      .call('post', utcPatients, utc.cookie)
      .send({ ...fixture, dateOfBirth: today })
      .expect(400);
    await http.call('post', `${utcPatients}/search`, utc.cookie).send({ dob: today }).expect(400);
  });

  it('caps both duplicate responses at ten and orders twelve matches by strength and ID', async () => {
    const staff = await http.member([owner]);
    const ids = Array.from(
      { length: 12 },
      (_, index) => `60000000-0000-0000-0000-${String(index + 1).padStart(12, '0')}`,
    );
    for (const index of [11, 3, 7, 10, 2, 6, 9, 1, 5, 8, 0, 4]) {
      await http.harness.adminPool.query(
        `INSERT INTO patients (id, organization_id, mrn, first_name, last_name, date_of_birth, email, phone)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          ids[index],
          organizationA,
          `MRN-${String(index + 1000).padStart(6, '0')}`,
          index >= 4 ? fixture.firstName : 'Cyril',
          index >= 4 ? fixture.lastName : 'Meadow',
          fixture.dateOfBirth,
          index >= 4 ? fixture.email : null,
          index < 4 || index >= 8 ? fixture.phone : null,
        ],
      );
    }
    const expected = [...ids.slice(8), ...ids.slice(4, 8), ...ids.slice(0, 4)];
    const warning = await http.call('post', path, staff.cookie).send(fixture).expect(409);
    expect(warning.body.truncated).toBe(true);
    expect(warning.body.matches.map(({ id }: { id: string }) => id)).toEqual(expected.slice(0, 10));
    const registered = await http
      .call('post', path, staff.cookie)
      .send({ ...fixture, acknowledgeDuplicates: true })
      .expect(201);
    const duplicatesPath = `${path}/${registered.body.id}/possible-duplicates`;
    const first = await http
      .call('get', duplicatesPath, staff.cookie)
      .query({ limit: 100 })
      .expect(200);
    expect(first.body.truncated).toBe(true);
    expect(first.body.items.map(({ id }: { id: string }) => id)).toEqual(expected.slice(0, 10));
    expect(first.body.nextCursor).toEqual(expect.any(String));
    const final = await http
      .call('get', duplicatesPath, staff.cookie)
      .query({ cursor: first.body.nextCursor })
      .expect(200);
    expect(final.body.items.map(({ id }: { id: string }) => id)).toEqual(expected.slice(10));
    expect(final.body.truncated).toBe(false);
    expect(final.body.nextCursor).toBeNull();
  });

  it('rejects marking an already verified patient as a duplicate', async () => {
    const staff = await http.member([receptionist]);
    const verified = await http.call('post', path, staff.cookie).send(fixture).expect(201);
    const existing = await pendingPatient(http.harness);
    const result = await http
      .call('post', `${path}/${verified.body.id}/mark-duplicate`, staff.cookie)
      .send({ existingPatientId: existing })
      .expect(409);
    expect(result.body.code).toBe('PATIENT_STATE_CHANGED');
    const {
      rows: [state],
    } = await http.harness.adminPool.query(
      'SELECT status, verification_status FROM patients WHERE id=$1',
      [verified.body.id],
    );
    expect(state).toEqual({ status: 'active', verification_status: 'verified' });
  });

  it('validates the preferred branch status and tenancy without leaking existence', async () => {
    const staff = await http.member([receptionist]);
    const inactiveBranch = randomUUID();
    await http.harness.adminPool.query(
      `INSERT INTO branches (id, organization_id, name, code, timezone, status)
       VALUES ($1, $2, 'Inactive branch', 'BIN', 'UTC', 'inactive')`,
      [inactiveBranch, organizationA],
    );
    const inactive = await http
      .call('post', path, staff.cookie)
      .send({ ...fixture, preferredBranchId: inactiveBranch })
      .expect(422);
    expect(inactive.body.code).toBe('BRANCH_INACTIVE');
    const foreign = await http
      .call('post', path, staff.cookie)
      .send({ ...fixture, preferredBranchId: foreignBranch })
      .expect(404);
    expect(foreign.body.code).toBe('NOT_FOUND');
    expect(foreign.body.detail).toBe('The request could not be completed.');
  });

  it('issues unique six-digit MRNs for concurrent creations', async () => {
    const staff = await http.member([receptionist]);
    const created = await Promise.all(
      Array.from({ length: 6 }, (_, index) =>
        http
          .call('post', path, staff.cookie)
          .send({
            firstName: `Concurrent${index}`,
            lastName: `Patient${index}`,
            dateOfBirth: `1980-04-${String(index + 1).padStart(2, '0')}`,
            email: `concurrent-${index}@example.test`,
          })
          .expect(201),
      ),
    );
    const mrns = created.map(({ body }) => body.mrn);
    expect(mrns.every((mrn) => /^MRN-\d{6}$/.test(mrn))).toBe(true);
    expect(new Set(mrns).size).toBe(mrns.length);
  });

  it('stores only the selected reason code for a deactivation', async () => {
    const ownerMember = await http.member([owner]);
    const target = await pendingPatient(http.harness);
    const result = await http
      .call('post', `${path}/${target}/deactivate`, ownerMember.cookie)
      .send({ reasonCode: 'patient_request' })
      .expect(200);
    expect(result.body.status).toBe('inactive');
    const { rows } = await http.harness.adminPool.query(
      "SELECT changed_fields, metadata FROM audit_logs WHERE action='patient.deactivated' AND resource_id=$1",
      [target],
    );
    expect(rows).toEqual([
      { changed_fields: ['status'], metadata: { reasonCode: 'patient_request' } },
    ]);
  });

  it('requires a different active same-organization patient to deactivate a verified duplicate', async () => {
    const staff = await http.member([owner]);
    const verified = await http.call('post', path, staff.cookie).send(fixture).expect(201);
    const existing = await pendingPatient(http.harness);
    const inactive = await pendingPatient(http.harness);
    const foreign = await pendingPatient(http.harness, organizationB);
    await http.harness.adminPool.query("UPDATE patients SET status = 'inactive' WHERE id = $1", [
      inactive,
    ]);
    const deactivate = (existingPatientId?: string) =>
      http
        .call('post', `${path}/${verified.body.id}/deactivate`, staff.cookie)
        .send({ reasonCode: 'duplicate_of_existing', existingPatientId });
    await deactivate().expect(400);
    expect((await deactivate(verified.body.id).expect(422)).body.code).toBe('SAME_PATIENT');
    expect((await deactivate(foreign).expect(404)).body.code).toBe('NOT_FOUND');
    expect((await deactivate(inactive).expect(422)).body.code).toBe('EXISTING_PATIENT_INACTIVE');
    expect((await deactivate(existing).expect(200)).body.status).toBe('inactive');
    const { rows } = await http.harness.adminPool.query(
      "SELECT metadata FROM audit_logs WHERE action = 'patient.deactivated' AND resource_id = $1",
      [verified.body.id],
    );
    expect(rows).toEqual([
      { metadata: { reasonCode: 'duplicate_of_existing', existingPatientId: existing } },
    ]);
    const matched = await http.call('get', `${path}/${existing}`, staff.cookie).expect(200);
    expect(matched.body.status).toBe('active');
  });

  it.each(['registered_in_error', 'other'])(
    'audits ordinary deactivation with %s',
    async (reasonCode) => {
      const staff = await http.member([owner]);
      const target = await pendingPatient(http.harness);
      await http
        .call('post', `${path}/${target}/deactivate`, staff.cookie)
        .send({ reasonCode })
        .expect(200);
      const { rows } = await http.harness.adminPool.query(
        "SELECT metadata FROM audit_logs WHERE action = 'patient.deactivated' AND resource_id = $1",
        [target],
      );
      expect(rows).toEqual([{ metadata: { reasonCode } }]);
    },
  );

  it('rejects malformed reason fields and legacy free text on both actions', async () => {
    const staff = await http.member([owner]);
    const target = await pendingPatient(http.harness);
    const existingPatientId = await pendingPatient(http.harness);
    for (const [action, bodies] of [
      [
        'deactivate',
        [
          {},
          { reasonCode: 'unknown_code' },
          { reason: fixture.email },
          { reasonCode: 'other', reason: fixture.email },
          { reasonCode: 'other', existingPatientId },
        ],
      ],
      [
        'mark-duplicate',
        [
          {},
          { existingPatientId: 'invalid-id' },
          { existingPatientId, reasonCode: 'unknown_code' },
          { existingPatientId, reason: fixture.email },
          { existingPatientId, reasonCode: 'other', reason: fixture.email },
          { existingPatientId, reasonCode: 'duplicate_of_existing' },
        ],
      ],
    ] as const) {
      for (const body of bodies) {
        const response = await http
          .call('post', `${path}/${target}/${action}`, staff.cookie)
          .send(body)
          .expect(400);
        expect(response.body.code).toBe('INVALID_REQUEST');
        expect(response.text).not.toContain(fixture.email);
      }
    }
    const { rows } = await http.harness.adminPool.query(
      'SELECT action FROM audit_logs WHERE resource_id=$1',
      [target],
    );
    expect(rows).toEqual([]);
  });

  it('keeps demographics out of pino on duplicate and validation errors', async () => {
    const staff = await http.member([receptionist]);
    const captured: string[] = [];
    const stream = (logger as unknown as Record<symbol, { write: (chunk: string) => number }>)[
      pino.symbols.streamSym
    ];
    const write = vi.spyOn(stream, 'write').mockImplementation((data) => captured.push(data));
    const privateValues = [
      'Validation-Private',
      'Boundary-Private',
      'validation-private@example.test',
      '+17770000002',
    ];
    try {
      await http.call('post', path, staff.cookie).send(fixture).expect(201);
      const conflict = await http
        .call('post', path, staff.cookie)
        .send({ ...fixture, email: 'another-snowflower@example.test' })
        .expect(409);
      expect(conflict.body.code).toBe('POSSIBLE_DUPLICATE');
      const invalid = await http
        .call('post', path, staff.cookie)
        .send({
          firstName: privateValues[0],
          lastName: privateValues[1],
          dateOfBirth: '2999-01-01',
          email: privateValues[2],
          phone: privateValues[3],
        })
        .expect(400);
      expect(invalid.body.code).toBe('INVALID_REQUEST');
      const output = captured.join('') + invalid.text;
      for (const value of [...Object.values(fixture), ...privateValues])
        expect(output).not.toContain(value);
    } finally {
      write.mockRestore();
    }
  });
});
