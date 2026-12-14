import { storageProxyConfig } from '@clinik/shared';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWebServer } from '../../server/http-server';

describe('Web storage startup', () => {
  it.each([
    [{}, 'STORAGE_INTERNAL_ORIGIN, STORAGE_BUCKET'],
    [
      { STORAGE_INTERNAL_ORIGIN: 'https://private.invalid/path', STORAGE_BUCKET: 'clinik-files' },
      'STORAGE_INTERNAL_ORIGIN',
    ],
    [
      {
        STORAGE_INTERNAL_ORIGIN: 'https://user:private@host.invalid',
        STORAGE_BUCKET: 'private_bucket',
      },
      'STORAGE_INTERNAL_ORIGIN, STORAGE_BUCKET',
    ],
  ])('reports only invalid field names', (env, fields) => {
    expect(() => storageProxyConfig(env)).toThrow(new Error(fields));
  });

  it('exits before preparing Next when the compiled server has no storage origin', () => {
    mkdirSync('dist-server', { recursive: true });
    const output = mkdtempSync(join('dist-server', 'startup-'));
    try {
      const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
      const build = spawnSync(
        process.execPath,
        [tsc, '-p', 'tsconfig.server.json', '--outDir', output],
        {
          encoding: 'utf8',
          timeout: 30_000,
        },
      );
      expect(build.status, build.stdout + build.stderr).toBe(0);
      const env: NodeJS.ProcessEnv = { ...process.env, STORAGE_BUCKET: 'clinik-files', PORT: '0' };
      delete env.STORAGE_INTERNAL_ORIGIN;
      const startup = spawnSync(process.execPath, [join(output, 'server.js'), '--dev'], {
        env,
        encoding: 'utf8',
        timeout: 5_000,
      });
      expect(startup.status, startup.stderr).toBe(1);
      expect(startup.stderr.trim()).toBe('web startup failed STORAGE_INTERNAL_ORIGIN');
      expect(startup.stdout).toBe('');
    } finally {
      rmSync(output, { recursive: true });
    }
  }, 40_000);
});

describe('Custom web server', () => {
  afterEach(() => vi.restoreAllMocks());

  it('handles request and upgrade rejections without an unhandled rejection', async () => {
    const warn = vi.spyOn(console, 'error').mockImplementation(() => {});
    const reject = vi.fn();
    const abort = new DOMException('client disconnected', 'AbortError');
    const close = Object.assign(new Error('socket disconnected'), { code: 'ECONNRESET' });
    const server = createWebServer(
      async (incoming) => {
        if (incoming.url === '/abort') throw abort;
        throw new TypeError('private request details');
      },
      async () => {
        throw close;
      },
    );
    process.on('unhandledRejection', reject);
    try {
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      const port = (server.address() as AddressInfo).port;
      const status = (path: string, headers?: Record<string, string>) =>
        new Promise<number | undefined>((resolve, reject) => {
          request({ host: '127.0.0.1', port, path, headers }, (reply) => {
            reply.resume();
            resolve(reply.statusCode);
          })
            .on('error', reject)
            .end();
        });
      await expect(status('/abort')).rejects.toMatchObject({ code: 'ECONNRESET' });
      await expect(
        status('/upgrade', { Connection: 'upgrade', Upgrade: 'websocket' }),
      ).rejects.toMatchObject({ code: 'ECONNRESET' });
      expect(warn).not.toHaveBeenCalled();
      await expect(status('/error')).resolves.toBe(500);
      expect(warn).toHaveBeenCalledExactlyOnceWith('web request failed', 'TypeError');
      expect(reject).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', reject);
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });
});
