// M4–M6 full-audit web sweep (as-built/audits/2026-12-22-m4-m6-audit.md, sections F and G).
// Static checks over the M4–M6 screens. Ids `A46-W…` match the report. Probes named "current
// behaviour" pin a CONFIRMED finding; invert them when the fix lands.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { problemMessage } from '../../src/lib/api-client/problems';

const web = fileURLToPath(new URL('../../', import.meta.url));
const apiModules = fileURLToPath(new URL('../../../api/src/modules/', import.meta.url));
const fallback = problemMessage(undefined);

function files(directory: string, pattern = /\.(ts|tsx)$/): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) return files(path, pattern);
    return pattern.test(name) ? [path] : [];
  });
}

const m4m6Features = ['billing', 'portal', 'telehealth'].flatMap((feature) =>
  files(join(web, 'src/features', feature)),
);
const m4m6Pages = ['src/app/portal', 'src/app/(workspace)/o/[orgSlug]/billing'].flatMap((dir) =>
  files(join(web, dir)),
);

function matches(paths: string[], pattern: RegExp) {
  return paths.flatMap((path) =>
    readFileSync(path, 'utf8')
      .split('\n')
      .flatMap((line, index) =>
        pattern.test(line) ? [`${relative(web, path).replaceAll('\\', '/')}:${index + 1}`] : [],
      ),
  );
}

describe('A46 · M4–M6 web sweep', () => {
  it('A46-W1 every problem code the M4–M6 API can return has a mapped message', () => {
    const sources = [
      ...['telehealth', 'billing', 'portal'].flatMap((module) => files(join(apiModules, module))),
      ...files(join(apiModules, 'scheduling')).filter((path) => /appointment/.test(path)),
      join(apiModules, 'tenancy/invitation.service.ts'),
    ];
    const codes = new Set<string>();
    for (const path of sources) {
      const text = readFileSync(path, 'utf8');
      for (const match of text.matchAll(
        /(?:code: |(?:unprocessable|conflict|unavailable)\()'([A-Z][A-Z_]{3,})'/g,
      ))
        codes.add(match[1]!);
    }
    expect(codes.size).toBeGreaterThan(40);
    const unmapped = [...codes].filter((code) => problemMessage({ code }) === fallback).sort();
    expect(unmapped).toEqual([]);
  });

  it('A46-W2 money on M4–M6 screens is integer paise: no float arithmetic, display through formatInr', () => {
    expect(
      matches(m4m6Features, /toFixed\(|parseFloat\(|valueAsNumber|\/\s?100\b|\*\s?100\b/),
    ).toEqual([]);
    const billingUi = readFileSync(join(web, 'src/features/billing/billing-ui.tsx'), 'utf8');
    expect(billingUi).toMatch(/formatInr\(/);
  });

  it('A46-W3 date displays always use an explicit clinic or branch zone', () => {
    const zoneless = matches(m4m6Features, /toLocale(?:Date|Time)?String\(/);
    expect(zoneless).toEqual([]);
    // Times use Intl with an explicit zone and a 12-hour clock.
    for (const path of m4m6Features) {
      const text = readFileSync(path, 'utf8');
      for (const block of text.matchAll(/new Intl\.DateTimeFormat\([^)]*\{([^}]*)\}/g)) {
        expect(block[1], path).toMatch(/timeZone/);
        if (/hour:/.test(block[1]!)) expect(block[1], path).toMatch(/hour12: true/);
      }
    }
  });

  it('A46-W4 no browser storage anywhere and only static titles on M4–M6 pages', () => {
    expect(
      matches(files(join(web, 'src')), /localStorage|sessionStorage|indexedDB|document\.cookie/),
    ).toEqual([]);
    expect(matches(m4m6Features, /document\.title/)).toEqual([]);
    for (const path of m4m6Pages.filter((p) => p.endsWith('page.tsx'))) {
      const text = readFileSync(path, 'utf8');
      expect(text, path).not.toMatch(/generateMetadata/);
      const title = text.match(/title: (['`"])(.*?)\1/);
      if (title) expect(title[2], path).not.toMatch(/\$\{/);
    }
  });
});
