import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { canReadClinicalRecord } from '../../src/core/access/access';

it('gives doctors organization-wide clinical scope across branch assignments', () => {
  const patient = { organizationId: 'org-a', id: 'patient' };
  const actor = { orgId: 'org-a', roles: [{ role: 'doctor' as const, branchId: 'other-branch' }] };
  const owner = { role: 'org_owner' as const, branchId: null };
  expect(canReadClinicalRecord(actor, patient)).toBe(true);
  expect(canReadClinicalRecord({ ...actor, roles: [owner, ...actor.roles] }, patient)).toBe(true);
  for (const role of ['org_owner', 'org_admin', 'branch_manager', 'receptionist'] as const) {
    expect(canReadClinicalRecord({ ...actor, roles: [{ role, branchId: null }] }, patient)).toBe(
      false,
    );
  }
  expect(canReadClinicalRecord(actor, { ...patient, organizationId: 'org-b' })).toBe(false);
});

it('keeps EMR read-scope decisions in core access', () => {
  const directory = resolve(process.cwd(), 'src/modules/emr');
  const files = readdirSync(directory, { recursive: true, withFileTypes: true }).filter(
    (file) => file.isFile() && /\.(?:service|controller)\.ts$/.test(file.name),
  );
  expect(files.length).toBeGreaterThan(0);
  for (const file of files) {
    const source = readFileSync(resolve(file.parentPath, file.name), 'utf8').replace(
      /@Require\(['"]clinical\.(?:released\.)?read['"]\)/g,
      '',
    );
    expect(source, file.name).not.toMatch(
      /clinical\.(?:released\.)?read|canReadClinicalRecord|rolePermissions|coversBranch|\b(?:actor|tenant)\.roles\b|\{[^{}]*\broles\b[^{}]*\}\s*=\s*actor\b/,
    );
  }
});

it('allows a receptionist to read only the status projection at the assigned branch', () => {
  const actor = {
    orgId: 'org-a',
    roles: [{ role: 'receptionist' as const, branchId: 'branch-a' }],
  };
  const patient = { organizationId: 'org-a', id: 'patient' };
  expect(canReadClinicalRecord(actor, patient, 'branch-a')).toBe(true);
  expect(canReadClinicalRecord(actor, patient, 'branch-b')).toBe(false);
  expect(canReadClinicalRecord(actor, patient)).toBe(false);
  expect(canReadClinicalRecord(actor, { ...patient, organizationId: 'org-b' }, 'branch-a')).toBe(
    false,
  );
});
