import { networkErrorClass } from '@clinik/shared';
import { createServer } from 'node:http';
import type next from 'next';
import { applyPeerAsForwardedFor } from './peer-forwarding';

type App = ReturnType<typeof next>;
const disconnectCodes = new Set([
  'ABORT_ERR',
  'ECONNRESET',
  'EPIPE',
  'ERR_STREAM_PREMATURE_CLOSE',
  'REQUEST_CLOSED',
]);

function clientDisconnected(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === 'AbortError' ||
      ('code' in error && typeof error.code === 'string' && disconnectCodes.has(error.code)))
  );
}

export function createWebServer(
  handleRequest: ReturnType<App['getRequestHandler']>,
  handleUpgrade: ReturnType<App['getUpgradeHandler']>,
) {
  const server = createServer(async (request, response) => {
    try {
      applyPeerAsForwardedFor(request);
      await handleRequest(request, response);
    } catch (error) {
      if (request.aborted || response.destroyed || clientDisconnected(error)) {
        response.destroy();
        return;
      }
      console.error('web request failed', networkErrorClass(error));
      if (response.headersSent) response.destroy();
      else response.writeHead(500).end();
    }
  });
  server.on('upgrade', async (request, socket, head) => {
    try {
      applyPeerAsForwardedFor(request);
      await handleUpgrade(request, socket, head);
    } catch (error) {
      if (!socket.destroyed && !clientDisconnected(error))
        console.error('web upgrade failed', networkErrorClass(error));
      socket.destroy();
    }
  });
  return server;
}
