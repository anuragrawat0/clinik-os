import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { mapBundle } from '../../src/modules/fhir-import/synthea';

const directory = resolve(process.cwd(), '../../database/seed/synthea');
const files = readdirSync(directory)
  .filter((file) => file.endsWith('.json'))
  .sort();
const expected = [
  [1, 65, 27, 8, 15, 230, 549],
  [1, 33, 30, 0, 6, 131, 274],
  [1, 62, 27, 0, 12, 241, 439],
  [1, 109, 91, 1, 148, 1930, 1316],
  [1, 41, 22, 0, 10, 192, 410],
  [1, 52, 10, 0, 3, 111, 299],
];

it('maps all six fixtures with independent counts for each supported resource and skipped types', () => {
  expect(files).toHaveLength(6);
  for (const [index, file] of files.entries()) {
    const map = mapBundle(JSON.parse(readFileSync(resolve(directory, file), 'utf8')));
    expect(file === `${map.patient.sourceRef}.json`, `Bundle ${index + 1} filename`).toBe(true);
    expect(
      [
        Number(Boolean(map.patient)),
        map.encounters.length,
        map.conditions.length,
        map.allergies.length,
        map.medications.length,
        map.observations.length,
        Object.values(map.skipped).reduce((sum, count) => sum + count, 0),
      ],
      `Bundle ${index + 1}`,
    ).toEqual(expected[index]);
    expect(map.skipped.Claim).toBeGreaterThan(0);
    expect(map.skipped.DiagnosticReport).toBeGreaterThan(0);
  }
});

it('splits a blood pressure observation into independently keyed LOINC components', () => {
  const map = mapBundle(JSON.parse(readFileSync(resolve(directory, files[0]), 'utf8')));
  const systolic = map.observations.find((row) => row.code === '8480-6');
  expect(systolic?.sourceRef).toMatch(/#component-[12]$/);
  const base = systolic?.sourceRef.split('#')[0];
  const pair = map.observations.filter((row) => row.sourceRef.startsWith(`${base}#`));
  expect(pair.map(({ code }) => code).sort()).toEqual(['8462-4', '8480-6']);
  expect(new Set(pair.map(({ effectiveAt }) => effectiveAt.toISOString())).size).toBe(1);
});

it('rejects a malformed bundle rather than silently importing an incomplete patient', () => {
  expect(() =>
    mapBundle({
      resourceType: 'Bundle',
      type: 'transaction',
      entry: [{ resource: { id: 'bad', resourceType: 'Patient' } }],
    }),
  ).toThrow();
});
