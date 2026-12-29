import { createServer, type AddressInfo } from 'node:net';
import { symbols, type DestinationStream } from 'pino';
import { afterEach, expect, it, vi } from 'vitest';
import { logger } from '../../src/core/logging/logger';
import { mailNetworkCode } from '../../src/core/logging/startup-failure';
import { AuthMailer, createSmtpTransport } from '../../src/modules/notifications/auth-mailer';
import { logNotificationError } from '../../src/modules/notifications/notification-log';

const recipient = 'synthetic-recipient@example.test';
const token = 'synthetic-reset-token';
const mailError = (values: object) =>
  Object.assign(new Error(`connect failed for ${recipient} at 192.0.2.7:1025`), values);

function capture() {
  const lines: string[] = [];
  const stream = Reflect.get(logger, symbols.streamSym) as DestinationStream;
  vi.spyOn(stream, 'write').mockImplementation((line) => {
    lines.push(line);
  });
  return lines;
}
afterEach(() => vi.restoreAllMocks());

/** A port that was free a moment ago, so a connection to it is refused. */
async function closedPort() {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

it('logs ECONNREFUSED from the real mail transport, and nothing about the message', async () => {
  const lines = capture();
  const smtp = { SMTP_HOST: '127.0.0.1', SMTP_PORT: await closedPort() };
  const mailer = new AuthMailer(createSmtpTransport(smtp), {
    ...smtp,
    MAIL_FROM: 'no-reply@example.test',
    APP_BASE_URL: 'http://127.0.0.1:3000',
  });
  await mailer.send('password_reset', token, async () => recipient);
  expect(lines).toHaveLength(1);
  const { level, time, service, ...fields } = JSON.parse(lines[0]!);
  expect([level, typeof time, typeof service]).toEqual([40, 'number', 'string']);
  expect(fields).toEqual({
    errorClass: 'Error',
    systemCode: 'ESOCKET',
    networkCode: 'ECONNREFUSED',
    msg: 'An authentication email could not be sent.',
  });
});

it('logs the same code when the worker cannot send a reminder', () => {
  const lines = capture();
  logNotificationError(mailError({ code: 'ESOCKET', originalCode: 'ECONNREFUSED' }), 'notice-id');
  expect(JSON.parse(lines[0]!)).toMatchObject({ code: 'ESOCKET', networkCode: 'ECONNREFUSED' });
  expect(lines.join('')).not.toMatch(/recipient|192\.0\.2\.7/);
});

it.each([
  ['a known network code', { originalCode: 'ENOTFOUND' }, 'ENOTFOUND'],
  ['no original code', {}, undefined],
  ['text in place of a code', { originalCode: `refused for ${recipient}` }, undefined],
  ['a code outside the list', { originalCode: 'SECRET_VALUE' }, undefined],
  ['a value that is not text', { originalCode: { recipient } }, undefined],
])('reads %s', (_name, values, expected) => {
  expect(mailNetworkCode(mailError({ code: 'ESOCKET', ...values }))).toBe(expected);
});

it('ignores anything that is not an error', () => {
  expect(mailNetworkCode({ originalCode: 'ECONNREFUSED' })).toBeUndefined();
  expect(mailNetworkCode(undefined)).toBeUndefined();
});
