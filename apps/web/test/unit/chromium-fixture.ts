import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';
import type { Vite } from 'vitest/node';

const isCI = process.env.CI !== undefined;
const candidates = [
  chromium.executablePath(),
  ...(!isCI ? ['/usr/bin/google-chrome', '/usr/bin/chromium'] : []),
];
const executablePath = candidates.find((path) => existsSync(path));
export const skipChromiumFixture = !executablePath && !isCI;

export async function launchChromiumFixture(fixture = './ui-accessibility-fixture.tsx') {
  if (!executablePath) throw new Error('Playwright Chromium is required for the browser fixture.');

  const root = fileURLToPath(new URL('../../', import.meta.url));
  const entry = fileURLToPath(new URL(fixture, import.meta.url));
  const requireFromVitest = createRequire(import.meta.resolve('vitest/node'));
  const { build }: typeof Vite = await import(
    pathToFileURL(requireFromVitest.resolve('vite')).href
  );
  const nextStub = fileURLToPath(new URL('./m2a-browser-next.tsx', import.meta.url));
  const output = await build({
    root,
    configFile: false,
    logLevel: 'error',
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('../../src', import.meta.url)),
        'next/link': nextStub,
        'next/navigation': nextStub,
      },
    },
    oxc: { jsx: { runtime: 'automatic', development: false } },
    build: { write: false, lib: { entry, name: 'Fixture', formats: ['iife'] } },
  });
  if (!Array.isArray(output)) throw new Error('Expected a browser bundle.');
  const files = output.flatMap(({ output: built }) => built);
  const script = files.find(({ type }) => type === 'chunk');
  if (script?.type !== 'chunk') throw new Error('Expected a JavaScript chunk.');
  // Only fixtures that import a stylesheet produce one.
  const css = files.flatMap((file) =>
    file.type === 'asset' && file.fileName.endsWith('.css') ? [String(file.source)] : [],
  );
  return {
    bundle: script.code,
    css: css.join('\n'),
    browser: await chromium.launch({ executablePath }),
  };
}
