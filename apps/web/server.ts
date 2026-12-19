/**
 * Custom Next.js server. It exists for one reason: to overwrite X-Forwarded-For with the real TCP
 * peer before Next's /api rewrite proxies the request (see server/peer-forwarding.ts). Routing,
 * rewrites and pages are otherwise unchanged. `--dev` runs Next in development mode.
 */
import { networkErrorClass, storageProxyConfig } from '@clinik/shared';
import { createWebServer } from './server/http-server';

const dev = process.argv.includes('--dev');
const hostname = '0.0.0.0';
const port = Number(process.env.PORT ?? 3000);

async function start() {
  try {
    storageProxyConfig(process.env);
  } catch (error) {
    console.error('web startup failed', error instanceof Error ? error.message : 'UnknownError');
    process.exitCode = 1;
    return;
  }

  // Loading Next takes seconds on a busy machine: a bad storage configuration must fail first.
  const { createNextApp } = await import('./server/next-app.js');
  const app = createNextApp({ dev, hostname, port });
  await app.prepare();
  const server = createWebServer(app.getRequestHandler(), app.getUpgradeHandler());
  server.listen(port, hostname, () => {
    console.log(`web listening on http://${hostname}:${port} (${dev ? 'dev' : 'production'})`);
  });
}

void start().catch((error: unknown) => {
  console.error('web startup failed', networkErrorClass(error));
  process.exitCode = 1;
});
