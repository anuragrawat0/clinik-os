import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/**
 * The web unit suite runs as part of the root `pnpm test`. To run it on its own:
 *
 *   pnpm --filter @clinik/web test
 */
export default defineConfig({
  oxc: { jsx: { runtime: 'automatic' } },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    include: ['test/unit/**/*.{spec,test}.{ts,tsx}'],
    environment: 'node',
    // Most files start their own Chromium. More than six at once made tests with short limits time out.
    maxWorkers: Math.min(6, Math.max(1, availableParallelism() - 1)),
  },
});
