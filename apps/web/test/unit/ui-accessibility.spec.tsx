import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium, expect, type Browser, type Page } from '@playwright/test';
import { afterAll, afterEach, beforeAll, beforeEach, describe, it } from 'vitest';
import type { Vite } from 'vitest/node';

const isCI = process.env.CI !== undefined;
const playwrightChromium = chromium.executablePath();
const candidates = isCI
  ? [playwrightChromium]
  : [playwrightChromium, '/usr/bin/google-chrome', '/usr/bin/chromium'];
const executablePath = candidates.find((path) => existsSync(path));

describe.skipIf(!executablePath && !isCI)('UI keyboard accessibility in Chromium', () => {
  let browser: Browser;
  let page: Page;
  let bundle: string;

  beforeAll(async () => {
    if (!executablePath) {
      throw new Error(
        'Playwright Chromium is missing in CI. Run `pnpm exec playwright install --with-deps chromium` before `pnpm test`.',
      );
    }

    const root = fileURLToPath(new URL('../../', import.meta.url));
    const entry = fileURLToPath(new URL('./ui-accessibility-fixture.tsx', import.meta.url));
    // Resolve the bundler already installed with Vitest.
    const vitestRequire = createRequire(import.meta.resolve('vitest/node'));
    const viteUrl = pathToFileURL(vitestRequire.resolve('vite')).href;
    const { build }: typeof Vite = await import(viteUrl);
    const output = await build({
      root,
      configFile: false,
      logLevel: 'error',
      define: { 'process.env.NODE_ENV': JSON.stringify('production') },
      resolve: { alias: { '@': fileURLToPath(new URL('../../src', import.meta.url)) } },
      oxc: { jsx: { runtime: 'automatic', development: false } },
      build: { write: false, lib: { entry, name: 'Fixture', formats: ['iife'] } },
    });
    if (!Array.isArray(output)) throw new Error('Expected a browser bundle.');
    const script = output
      .flatMap(({ output: files }) => files)
      .find(({ type }) => type === 'chunk');
    if (script?.type !== 'chunk') throw new Error('Expected a JavaScript chunk.');
    bundle = script.code;
    browser = await chromium.launch({ executablePath });
  }, 30_000);

  afterAll(async () => {
    await browser?.close();
  });

  beforeEach(async () => {
    page = await browser.newPage();
    page.setDefaultTimeout(3_000);
    const errors: Error[] = [];
    page.on('pageerror', (error) => errors.push(error));
    await page.setContent('<div id="root"></div>');
    await page.addScriptTag({ content: bundle });
    try {
      await expect(page.getByRole('button', { name: 'Edit branch' })).toBeVisible({
        timeout: 2_000,
      });
    } catch (error) {
      throw new AggregateError([error, ...errors], 'The React browser fixture did not render.');
    }
  });

  afterEach(async () => {
    await page?.close();
  });

  it('moves focus into the form dialog and returns it after Escape', async () => {
    const trigger = page.getByRole('button', { name: 'Edit branch' });
    await trigger.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Edit branch' });
    const name = dialog.getByRole('textbox', { name: 'Name' });
    await expect(name).toBeFocused();
    await expect(name).toHaveAttribute('aria-invalid', 'true');
    await expect(name).toHaveAccessibleDescription('Enter a branch name.');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  it('focuses Cancel in a confirmation and restores focus after Escape', async () => {
    const trigger = page.getByRole('button', { name: 'Remove member' });
    await trigger.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('alertdialog', { name: 'Remove member' });
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  it('filters and selects a combobox option using the keyboard', async () => {
    const trigger = page.getByRole('button', { name: 'Assigned branch' });
    await trigger.focus();
    await page.keyboard.press('Enter');
    const search = page.getByRole('combobox', { name: 'Search branches' });
    await expect(search).toBeFocused();
    await search.fill('Branch');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(search).toBeHidden();
    await expect(trigger).toHaveText('Branch B');
    await expect(trigger).toBeFocused();
  });
});
