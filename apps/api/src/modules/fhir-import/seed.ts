import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { and, eq, isNotNull, sql } from 'drizzle-orm';
import { AuditWriter } from '../../core/audit';
import type { DatabaseConnection } from '../../core/db/database.module';
import { organizations } from '../../core/db/schema/m1a';
import { patients } from '../../core/db/schema/m2a';
import {
  allergies,
  diagnoses,
  encounters,
  prescriptionItems,
  prescriptions,
} from '../../core/db/schema/m3a';
import { observations } from '../../core/db/schema/m3b';
import { runInTenant } from '../../core/jobs/run-in-tenant';
import { mapBundle, type ResourceType, type SyntheaBundle } from './synthea';

type Counts = Record<ResourceType, { inserted: number; alreadyPresent: number }>;
function resourceCounts(): Counts {
  return {
    Patient: { inserted: 0, alreadyPresent: 0 },
    Encounter: { inserted: 0, alreadyPresent: 0 },
    Condition: { inserted: 0, alreadyPresent: 0 },
    AllergyIntolerance: { inserted: 0, alreadyPresent: 0 },
    MedicationRequest: { inserted: 0, alreadyPresent: 0 },
    Observation: { inserted: 0, alreadyPresent: 0 },
  };
}

export function importBundle(connection: DatabaseConnection, orgId: string, bundle: SyntheaBundle) {
  return runInTenant(connection.db, orgId, async (tx) => {
    const counts = resourceCounts();
    const source = { organizationId: orgId, sourceSystem: 'synthea' as const };
    const [newPatient] = await tx
      .insert(patients)
      .values({
        ...bundle.patient,
        ...source,
        mrn: sql`'MRN-' || lpad(nextval('mrn_seq')::text, 6, '0')`,
        verificationStatus: 'verified',
        verifiedAt: sql`now()`,
      })
      .onConflictDoNothing({
        target: [patients.organizationId, patients.sourceSystem, patients.sourceRef],
        where: isNotNull(patients.sourceRef),
      })
      .returning({ id: patients.id });
    const [existing] = newPatient
      ? []
      : await tx
          .select({ id: patients.id })
          .from(patients)
          .where(
            and(
              eq(patients.organizationId, orgId),
              eq(patients.sourceSystem, 'synthea'),
              eq(patients.sourceRef, bundle.patient.sourceRef),
            ),
          );
    const patientId = (newPatient ?? existing)?.id;
    if (!patientId) throw new Error('SYNTHETIC_PATIENT_MISSING');
    const clinicalSource = { ...source, patientId };
    const count = (resource: ResourceType, total: number, inserted: number) => {
      counts[resource] = { inserted, alreadyPresent: total - inserted };
    };
    count('Patient', 1, Number(Boolean(newPatient)));

    const newEncounters = bundle.encounters.length
      ? await tx
          .insert(encounters)
          .values(
            bundle.encounters.map((row) => ({
              ...row,
              ...clinicalSource,
              encounterType: 'imported' as const,
              status: 'closed' as const,
            })),
          )
          .onConflictDoNothing({
            target: [encounters.organizationId, encounters.sourceSystem, encounters.sourceRef],
            where: isNotNull(encounters.sourceRef),
          })
          .returning({ id: encounters.id, sourceRef: encounters.sourceRef })
      : [];
    count('Encounter', bundle.encounters.length, newEncounters.length);
    const patientEncounters =
      newEncounters.length === bundle.encounters.length
        ? newEncounters
        : await tx
            .select({ id: encounters.id, sourceRef: encounters.sourceRef })
            .from(encounters)
            .where(
              and(
                eq(encounters.organizationId, orgId),
                eq(encounters.patientId, patientId),
                eq(encounters.sourceSystem, 'synthea'),
              ),
            );
    const encounterIds = new Map(patientEncounters.map(({ id, sourceRef }) => [sourceRef, id]));
    if (bundle.encounters.some(({ sourceRef }) => !encounterIds.has(sourceRef)))
      throw new Error('SYNTHETIC_ENCOUNTER_CONFLICT');
    const encounterLink = (ref: string | undefined) =>
      ref === undefined ? undefined : encounterIds.get(ref);

    const conditions = bundle.conditions.length
      ? await tx
          .insert(diagnoses)
          .values(
            bundle.conditions.map(({ encounterRef, ...row }) => ({
              ...row,
              ...clinicalSource,
              encounterId: encounterLink(encounterRef),
              codeSystem: 'snomed' as const,
            })),
          )
          .onConflictDoNothing({
            target: [diagnoses.organizationId, diagnoses.sourceSystem, diagnoses.sourceRef],
            where: isNotNull(diagnoses.sourceRef),
          })
          .returning({ id: diagnoses.id })
      : [];
    count('Condition', bundle.conditions.length, conditions.length);

    const allergyRows = bundle.allergies.length
      ? await tx
          .insert(allergies)
          .values(bundle.allergies.map((row) => ({ ...row, ...clinicalSource })))
          .onConflictDoNothing({
            target: [allergies.organizationId, allergies.sourceSystem, allergies.sourceRef],
            where: isNotNull(allergies.sourceRef),
          })
          .returning({ id: allergies.id })
      : [];
    count('AllergyIntolerance', bundle.allergies.length, allergyRows.length);

    const medicationRows = bundle.medications.length
      ? await tx
          .insert(prescriptions)
          .values(
            bundle.medications.map(({ encounterRef, ...row }) => ({
              ...row,
              ...clinicalSource,
              encounterId: encounterLink(encounterRef),
            })),
          )
          .onConflictDoNothing({
            target: [
              prescriptions.organizationId,
              prescriptions.sourceSystem,
              prescriptions.sourceRef,
            ],
            where: isNotNull(prescriptions.sourceRef),
          })
          .returning({ id: prescriptions.id, sourceRef: prescriptions.sourceRef })
      : [];
    if (medicationRows.length) {
      const items = new Map(bundle.medications.map(({ sourceRef, item }) => [sourceRef, item]));
      await tx.insert(prescriptionItems).values(
        medicationRows.map(({ id, sourceRef }) => {
          const item = sourceRef && items.get(sourceRef);
          if (!item) throw new Error('SYNTHETIC_MEDICATION_MISSING');
          return {
            ...item,
            organizationId: orgId,
            prescriptionId: id,
            medicationCodeSystem: 'rxnorm' as const,
          };
        }),
      );
    }
    count('MedicationRequest', bundle.medications.length, medicationRows.length);

    const observationRows = bundle.observations.length
      ? await tx
          .insert(observations)
          .values(
            bundle.observations.map(({ encounterRef, ...row }) => ({
              ...row,
              ...clinicalSource,
              encounterId: encounterLink(encounterRef),
            })),
          )
          .onConflictDoNothing({
            target: [
              observations.organizationId,
              observations.sourceSystem,
              observations.sourceRef,
            ],
            where: isNotNull(observations.sourceRef),
          })
          .returning({ id: observations.id })
      : [];
    count('Observation', bundle.observations.length, observationRows.length);

    await new AuditWriter(connection).record(
      {
        action: 'synthea.bundle_imported',
        outcome: 'success',
        actorType: 'system',
        organizationId: orgId,
        patientId,
        resourceType: 'synthea_bundle',
        metadata: { ...counts, skipped: bundle.skipped },
      },
      tx,
    );
    return counts;
  });
}

export async function seedDirectory(
  connection: DatabaseConnection,
  slug: string,
  directory: string,
) {
  const [organization] = await connection.db
    .select({ id: organizations.id })
    .from(organizations)
    .where(and(eq(organizations.slug, slug), eq(organizations.status, 'active')));
  if (!organization) throw new Error('SYNTHETIC_ORGANIZATION_MISSING');
  const paths = (await readdir(directory, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.json'))
    .map(({ name }) => name)
    .sort();
  const resources = resourceCounts();
  const skipped: Record<string, number> = {};
  const failedBundles: number[] = [];
  for (const [index, name] of paths.entries()) {
    try {
      const bundle = mapBundle(JSON.parse(await readFile(join(directory, name), 'utf8')));
      const counts = await importBundle(connection, organization.id, bundle);
      for (const resource of Object.keys(resources) as ResourceType[]) {
        resources[resource].inserted += counts[resource].inserted;
        resources[resource].alreadyPresent += counts[resource].alreadyPresent;
      }
      for (const [type, count] of Object.entries(bundle.skipped))
        skipped[type] = (skipped[type] ?? 0) + count;
    } catch {
      failedBundles.push(index + 1);
    }
  }
  return { bundles: paths.length, resources, skipped, failedBundles };
}
