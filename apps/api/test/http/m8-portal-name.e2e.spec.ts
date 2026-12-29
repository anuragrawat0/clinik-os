import { symbols, type DestinationStream } from 'pino';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { logger } from '../../src/core/logging/logger';
import {
  AUTH_MAIL_TRANSPORT,
  type AuthMailTransport,
} from '../../src/modules/notifications/auth-mailer';
import { organizationA, organizationB } from '../db/harness';
import { api, pendingPatient, startM2aHttp, type M2aHttp } from '../helpers/m2a-http';
import { portalUser } from '../helpers/m5-billing';

const profiles = `${api}/portal/profiles`;
let http: M2aHttp;
const query = async (text: string, values: unknown[] = []) =>
  (await http.harness.adminPool.query(text, values)).rows;
const link = (orgId: string, patientId: string, userId: string) =>
  query('INSERT INTO patient_accounts (organization_id, patient_id, user_id) VALUES ($1, $2, $3)', [
    orgId,
    patientId,
    userId,
  ]);

/** Collects what the API logs. The logger writes to its own stream, not through process.stdout. */
function capture() {
  const lines: string[] = [];
  const stream = Reflect.get(logger, symbols.streamSym) as DestinationStream;
  vi.spyOn(stream, 'write').mockImplementation((line) => {
    lines.push(line);
  });
  return lines;
}

describe('patient name in the portal, and mail that cannot be sent', () => {
  beforeAll(async () => {
    http = await startM2aHttp();
  }, 180_000);
  beforeEach(() => http.seed());
  afterEach(() => vi.restoreAllMocks());
  afterAll(() => http?.close());

  it("returns the names of the signed-in user's own profiles only, and never records them", async () => {
    const asha = await pendingPatient(http.harness, organizationA, 'Sentinel-Asha', 'Rao');
    const ravi = await pendingPatient(http.harness, organizationB, 'Sentinel-Ravi', 'Iyer');
    const other = await pendingPatient(http.harness, organizationA, 'Sentinel-Other', 'Person');
    // In the same clinic, but linked to nobody.
    await pendingPatient(http.harness, organizationA, 'Sentinel-Unlinked', 'Person');
    const user = await portalUser(http, asha);
    await link(organizationB, ravi, user.id);
    const stranger = await portalUser(http, other);

    const lines = capture();
    const own = await http.call('get', profiles, user.cookie).expect(200);
    const theirs = await http.call('get', profiles, stranger.cookie).expect(200);
    const signedOut = await http.call('get', profiles).expect(401);

    expect(
      own.body.map((row: { clinic: string; patientName: string }) => [row.clinic, row.patientName]),
    ).toEqual([
      ['Clinic A', 'Sentinel-Asha Rao'],
      ['Clinic B', 'Sentinel-Ravi Iyer'],
    ]);
    expect(own.text).not.toMatch(/Other|Unlinked/);
    expect(theirs.body.map((row: { patientName: string }) => row.patientName)).toEqual([
      'Sentinel-Other Person',
    ]);
    expect(signedOut.text).not.toContain('Sentinel');
    for (const row of [...own.body, ...theirs.body])
      expect(Object.keys(row).sort()).toEqual([
        'clinic',
        'patientId',
        'patientName',
        'slug',
        'timezone',
        'verified',
      ]);

    expect(lines.join('')).toContain(own.headers['x-request-id']);
    expect(lines.join('')).not.toContain('Sentinel');
    const audit = await query('SELECT * FROM audit_logs WHERE request_id = ANY($1)', [
      [own.headers['x-request-id'], theirs.headers['x-request-id']],
    ]);
    expect(audit).toHaveLength(3);
    expect(JSON.stringify(await query('SELECT * FROM audit_logs'))).not.toContain('Sentinel');
  });

  it('returns no name for a chart that is not active or a clinic that is suspended', async () => {
    const asha = await pendingPatient(http.harness, organizationA, 'Sentinel-Asha', 'Rao');
    const ravi = await pendingPatient(http.harness, organizationB, 'Sentinel-Ravi', 'Iyer');
    const user = await portalUser(http, asha);
    await link(organizationB, ravi, user.id);
    await query("UPDATE patients SET status = 'inactive' WHERE id = $1", [asha]);
    const one = await http.call('get', profiles, user.cookie).expect(200);
    expect(one.body).toHaveLength(1);
    expect(one.text).not.toContain('Asha');
    await query("UPDATE organizations SET status = 'suspended' WHERE id = $1", [organizationB]);
    const none = await http.call('get', profiles, user.cookie).expect(404);
    expect(none.text).not.toContain('Sentinel');
  });

  it('answers a forgotten password the same for every email and logs only the network code', async () => {
    const { id } = await http.member([{ role: 'org_owner', branchId: null }]);
    const [{ email }] = await query('SELECT email FROM users WHERE id = $1', [id]);
    const sendMail = vi
      .spyOn(http.app.get<AuthMailTransport>(AUTH_MAIL_TRANSPORT), 'sendMail')
      .mockImplementation(({ text }) =>
        Promise.reject(
          Object.assign(new Error(`connect ECONNREFUSED for ${email}: ${String(text)}`), {
            code: 'ESOCKET',
            originalCode: 'ECONNREFUSED',
          }),
        ),
      );
    const lines = capture();
    const answers = [];
    for (const address of [email, 'nobody@example.test']) {
      const answer = await http
        .call('post', `${api}/auth/password/forgot`)
        .send({ email: address })
        .expect(202);
      answers.push([answer.status, answer.body, Object.keys(answer.headers).sort()]);
    }
    expect(answers[0]).toEqual(answers[1]);
    expect(answers[0]![1]).toEqual({ accepted: true });
    await vi.waitFor(() => expect(lines.join('')).toContain('"networkCode":"ECONNREFUSED"'));
    expect(sendMail).toHaveBeenCalledTimes(1);
    const token = /token=([\w-]+)/.exec(String(sendMail.mock.calls[0]![0].text))![1]!;
    expect(token.length).toBeGreaterThan(20);
    for (const secret of [email, token, 'connect ECONNREFUSED'])
      expect(lines.join('')).not.toContain(secret);
  });
});
