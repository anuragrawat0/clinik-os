import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import { DatabaseError } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { logWorkerStartupFailure, StartupFailure } from '../../src/core/logging/startup-failure';
import { runEntry } from '../helpers/run-entry';

const password = 'synthetic-worker-password';
const databaseUrl = (port: number) =>
  `postgresql://clinic_worker:${password}@127.0.0.1:${port}/synthetic`;

const startWorker = (overrides: Record<string, string>) => runEntry('src/worker.ts', overrides);

describe('worker startup failure', () => {
  it('logs the step, class, codes and configuration fields from the real entry point', async () => {
    // Accepts, then closes without a reply, as a broken Docker port forward does.
    const closing = createServer((socket) => {
      socket.on('error', () => undefined);
      socket.once('data', () => socket.end());
    });
    closing.listen(0, '127.0.0.1');
    await once(closing, 'listening');
    const unused = createServer().listen(0, '127.0.0.1');
    await once(unused, 'listening');
    const unusedPort = (unused.address() as AddressInfo).port;
    unused.close();
    await once(unused, 'close');

    try {
      const [closed, refused, invalid] = await Promise.all([
        startWorker({ WORKER_DATABASE_URL: databaseUrl((closing.address() as AddressInfo).port) }),
        startWorker({ WORKER_DATABASE_URL: databaseUrl(unusedPort) }),
        startWorker({ WORKER_DATABASE_URL: password, SMTP_PORT: 'not-a-port' }),
      ]);

      const roleQuery = { step: 'db.role-self-check.query', errorClass: 'Error', code: null };
      const msg = 'Worker startup failed';
      expect(closed.fatal, closed.output).toEqual([
        expect.objectContaining({
          ...roleQuery,
          systemCode: null,
          configFields: [],
          reason: 'database-connection-closed',
          msg,
        }),
      ]);
      expect(refused.fatal, refused.output).toEqual([
        expect.objectContaining({
          ...roleQuery,
          systemCode: 'ECONNREFUSED',
          configFields: [],
          msg,
        }),
      ]);
      expect(invalid.fatal, invalid.output).toEqual([
        expect.objectContaining({
          step: 'config.load',
          errorClass: 'ZodError',
          code: null,
          systemCode: null,
          configFields: ['SMTP_PORT', 'WORKER_DATABASE_URL'],
          msg,
        }),
      ]);
      for (const { exitCode, output } of [closed, refused, invalid]) {
        expect(exitCode).toBe(1);
        expect(output).not.toContain(password);
        expect(output).not.toContain('not-a-port');
      }
    } finally {
      closing.close();
    }
  }, 60_000);

  it('logs the SQLSTATE without the message or detail', () => {
    const cause = new DatabaseError(`Failed for ${password}`, 0, 'error');
    cause.code = '28P01';
    cause.detail = password;
    const fatal = vi.fn();
    logWorkerStartupFailure(
      { fatal },
      'nest.create',
      new StartupFailure('db.role-self-check.query', cause),
    );
    expect(fatal.mock.calls).toEqual([
      [
        {
          step: 'db.role-self-check.query',
          errorClass: 'DatabaseError',
          code: '28P01',
          systemCode: null,
          configFields: [],
        },
        'Worker startup failed',
      ],
    ]);
  });
});
