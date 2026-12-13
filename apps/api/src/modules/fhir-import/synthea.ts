import { z } from 'zod';

const id = z.string().regex(/^[A-Za-z0-9.-]{1,64}$/);
const date = z.iso.date();
const instant = z.iso.datetime({ offset: true }).transform((value) => new Date(value));
const label = z.string().trim().min(1);
const base = z.object({ id, resourceType: z.string() });
const reference = z.object({ reference: z.string(), display: label.optional() });
const coding = z.object({ system: z.string().optional(), code: label, display: label.optional() });
const concept = z.object({ coding: z.array(coding).default([]), text: label.optional() });
const bundle = z.object({
  resourceType: z.literal('Bundle'),
  type: z.literal('transaction'),
  entry: z.array(z.object({ resource: z.unknown() })).min(1),
});
const patientSchema = base.extend({
  name: z.array(z.object({ given: z.array(label.max(100)).min(1), family: label.max(100) })).min(1),
  birthDate: date,
  gender: z.enum(['male', 'female', 'other', 'unknown']),
  deceasedDateTime: instant.optional(),
  address: z
    .array(
      z.object({
        line: z.array(label).optional(),
        city: label.optional(),
        state: label.optional(),
        postalCode: label.optional(),
        country: label.optional(),
      }),
    )
    .optional(),
});
const encounterSchema = base.extend({
  subject: reference,
  period: z.object({ start: instant, end: instant.optional() }),
  participant: z.array(z.object({ individual: reference.optional() })).optional(),
  serviceProvider: reference.optional(),
});
const conditionSchema = base.extend({
  subject: reference,
  encounter: reference.optional(),
  code: concept,
  clinicalStatus: concept,
  verificationStatus: concept,
  onsetDateTime: z.string().optional(),
  abatementDateTime: z.string().optional(),
});
const allergySchema = base.extend({
  patient: reference,
  code: concept,
  clinicalStatus: concept,
  verificationStatus: concept,
  category: z.array(z.enum(['food', 'medication', 'environment', 'biologic'])).optional(),
  criticality: z.enum(['low', 'high', 'unable-to-assess']).optional(),
  reaction: z.array(z.object({ manifestation: z.array(concept) })).optional(),
});
const quantity = z.object({ value: z.number(), unit: label.optional(), code: label.optional() });
const medicationSchema = base.extend({
  subject: reference,
  encounter: reference.optional(),
  status: z.enum([
    'active',
    'completed',
    'cancelled',
    'stopped',
    'entered-in-error',
    'draft',
    'on-hold',
    'unknown',
  ]),
  medicationCodeableConcept: concept.optional(),
  medicationReference: reference.optional(),
  authoredOn: instant,
  requester: reference.optional(),
  dosageInstruction: z
    .array(
      z.object({
        text: label.optional(),
        route: concept.optional(),
        doseAndRate: z.array(z.object({ doseQuantity: quantity.optional() })).optional(),
        timing: z
          .object({
            repeat: z
              .object({
                frequency: z.number().optional(),
                period: z.number().optional(),
                periodUnit: label.optional(),
              })
              .optional(),
          })
          .optional(),
      }),
    )
    .optional(),
});
const componentSchema = z.object({
  code: concept,
  valueQuantity: quantity.optional(),
  valueCodeableConcept: concept.optional(),
  valueString: label.optional(),
  valueBoolean: z.boolean().optional(),
  valueInteger: z.number().int().optional(),
});
const observationSchema = base.extend({
  ...componentSchema.shape,
  subject: reference,
  encounter: reference.optional(),
  status: z.enum([
    'registered',
    'preliminary',
    'final',
    'amended',
    'corrected',
    'cancelled',
    'entered-in-error',
    'unknown',
  ]),
  effectiveDateTime: instant,
  category: z.array(concept).default([]),
  component: z.array(componentSchema).min(1).optional(),
});

const knownResources = [
  'Patient',
  'Encounter',
  'Condition',
  'AllergyIntolerance',
  'MedicationRequest',
  'Observation',
] as const;
export type ResourceType = (typeof knownResources)[number];
const supported = new Set<string>(knownResources);
const skippedTypes = new Set([
  'DiagnosticReport',
  'DocumentReference',
  'Procedure',
  'Immunization',
  'Claim',
  'ExplanationOfBenefit',
  'CarePlan',
  'CareTeam',
  'ImagingStudy',
  'Device',
  'SupplyDelivery',
  'Medication',
  'MedicationAdministration',
  'Provenance',
]);
const snomed = 'http://snomed.info/sct';
const rxnorm = 'http://www.nlm.nih.gov/research/umls/rxnorm';
const loinc = 'http://loinc.org';

function invalid(): never {
  throw new Error('INVALID_SYNTHETIC_BUNDLE');
}

function conceptDisplay(value: z.infer<typeof concept>) {
  return value.text ?? value.coding[0]?.display ?? value.coding[0]?.code ?? invalid();
}

function codeIn(value: z.infer<typeof concept>, system: string) {
  return value.coding.find((entry) => entry.system === system) ?? invalid();
}

function link(value: z.infer<typeof reference>, type: 'Patient' | 'Encounter' | 'Medication') {
  const prefix = value.reference.startsWith('urn:uuid:') ? 'urn:uuid:' : `${type}/`;
  if (!value.reference.startsWith(prefix)) invalid();
  return id.parse(value.reference.slice(prefix.length));
}

function datePart(value: string | undefined) {
  return value === undefined ? null : date.parse(value.slice(0, 10));
}

function mapPatient(resource: unknown) {
  const row = patientSchema.parse(resource);
  const [name] = row.name;
  const address = row.address?.[0];
  return {
    sourceRef: row.id,
    firstName: name.given[0],
    lastName: name.family,
    dateOfBirth: row.birthDate,
    gender: row.gender,
    deceasedAt: row.deceasedDateTime,
    status: row.deceasedDateTime ? ('deceased' as const) : ('active' as const),
    addressLine1: address?.line?.[0],
    addressLine2: address?.line?.[1],
    city: address?.city,
    region: address?.state,
    postalCode: address?.postalCode,
    country: address?.country === 'USA' ? 'US' : address?.country?.match(/^[A-Z]{2}$/)?.[0],
  };
}

function mapEncounter(row: z.infer<typeof encounterSchema>) {
  return {
    sourceRef: row.id,
    startedAt: row.period.start,
    endedAt: row.period.end,
    closedAt: row.period.end ?? row.period.start,
    externalProviderName: row.participant?.find((entry) => entry.individual?.display)?.individual
      ?.display,
    externalFacilityName: row.serviceProvider?.display,
  };
}

function mapCondition(row: z.infer<typeof conditionSchema>) {
  const code = codeIn(row.code, snomed);
  const clinicalStatus = z
    .enum(['active', 'recurrence', 'remission', 'resolved', 'inactive'])
    .parse(row.clinicalStatus.coding[0]?.code ?? 'active');
  const verificationStatus = z
    .enum(['provisional', 'confirmed', 'refuted', 'entered_in_error'])
    .parse((row.verificationStatus.coding[0]?.code ?? 'confirmed').replaceAll('-', '_'));
  return {
    sourceRef: row.id,
    encounterRef: row.encounter && link(row.encounter, 'Encounter'),
    code: code.code,
    display: code.display ?? conceptDisplay(row.code),
    clinicalStatus,
    verificationStatus,
    onsetDate: datePart(row.onsetDateTime),
    abatementDate: datePart(row.abatementDateTime),
  };
}

function mapAllergy(row: z.infer<typeof allergySchema>) {
  const [code] = row.code.coding;
  const status =
    row.verificationStatus.coding[0]?.code === 'entered-in-error'
      ? ('entered_in_error' as const)
      : z
          .enum(['active', 'inactive', 'resolved'])
          .parse(row.clinicalStatus.coding[0]?.code ?? 'active');
  return {
    sourceRef: row.id,
    substanceCode: code?.code,
    substanceCodeSystem: code
      ? code.system === snomed
        ? ('snomed' as const)
        : code.system === rxnorm
          ? ('rxnorm' as const)
          : ('other' as const)
      : undefined,
    substanceDisplay: conceptDisplay(row.code),
    category: row.category?.[0],
    status,
    criticality:
      row.criticality === 'unable-to-assess' ? ('unable_to_assess' as const) : row.criticality,
    reaction: row.reaction
      ?.flatMap((reaction) => reaction.manifestation.map(conceptDisplay))
      .join(', '),
  };
}

function mapMedication(
  row: z.infer<typeof medicationSchema>,
  medications: Map<string, z.infer<typeof concept>>,
) {
  const medication =
    row.medicationCodeableConcept ??
    (row.medicationReference && medications.get(link(row.medicationReference, 'Medication'))) ??
    invalid();
  const code = codeIn(medication, rxnorm);
  const dosage = row.dosageInstruction?.[0];
  const dose = dosage?.doseAndRate?.[0]?.doseQuantity;
  const repeat = dosage?.timing?.repeat;
  const statuses = {
    active: 'active',
    completed: 'completed',
    cancelled: 'cancelled',
    stopped: 'cancelled',
    'entered-in-error': 'entered_in_error',
    draft: 'draft',
    'on-hold': 'cancelled',
    unknown: 'completed',
  } as const;
  return {
    sourceRef: row.id,
    encounterRef: row.encounter && link(row.encounter, 'Encounter'),
    signedAt: row.authoredOn,
    status: statuses[row.status],
    externalPrescriberName: row.requester?.display,
    item: {
      medicationCode: code.code,
      medicationDisplay: code.display ?? conceptDisplay(medication),
      dose: dose
        ? [dose.value, dose.unit ?? dose.code].filter((part) => part !== undefined).join(' ')
        : undefined,
      route: dosage?.route && conceptDisplay(dosage.route),
      instructions: dosage?.text,
      frequency:
        repeat?.frequency && repeat.period && repeat.periodUnit
          ? `${repeat.frequency} / ${repeat.period} ${repeat.periodUnit}`
          : undefined,
    },
  };
}

function mapObservations(row: z.infer<typeof observationSchema>) {
  const categories = {
    'vital-signs': 'vital_signs',
    laboratory: 'laboratory',
    'social-history': 'social_history',
    survey: 'survey',
  } as const;
  const statuses = {
    registered: 'preliminary',
    preliminary: 'preliminary',
    final: 'final',
    amended: 'amended',
    corrected: 'amended',
    cancelled: 'entered_in_error',
    'entered-in-error': 'entered_in_error',
    unknown: 'preliminary',
  } as const;
  const category = row.category
    .flatMap((concept) => concept.coding)
    .find((entry) => Object.hasOwn(categories, entry.code));
  return (row.component ?? [row]).map((part, index) => {
    const code = codeIn(part.code, loinc);
    const number = part.valueQuantity?.value ?? part.valueInteger;
    const valueText = part.valueCodeableConcept
      ? conceptDisplay(part.valueCodeableConcept)
      : (part.valueString ??
        (part.valueBoolean === undefined ? undefined : String(part.valueBoolean)));
    if (number === undefined && valueText === undefined) invalid();
    return {
      sourceRef: row.component ? `${row.id}#component-${index + 1}` : row.id,
      encounterRef: row.encounter && link(row.encounter, 'Encounter'),
      category: category
        ? categories[category.code as keyof typeof categories]
        : ('other' as const),
      code: code.code,
      display: code.display ?? conceptDisplay(part.code),
      effectiveAt: row.effectiveDateTime,
      valueNumeric: number?.toString(),
      valueText,
      unit: part.valueQuantity?.unit ?? part.valueQuantity?.code,
      status: statuses[row.status],
    };
  });
}

export function mapBundle(input: unknown) {
  const entries = bundle
    .parse(input)
    .entry.map(({ resource }) => ({ resource, ...base.parse(resource) }));
  const people = entries.filter(({ resourceType }) => resourceType === 'Patient');
  if (people.length !== 1) invalid();
  const patient = mapPatient(people[0].resource);
  const medications = new Map(
    entries
      .filter(({ resourceType }) => resourceType === 'Medication')
      .map(({ id, resource }) => [id, z.object({ code: concept }).parse(resource).code]),
  );
  const result = {
    patient,
    encounters: [] as ReturnType<typeof mapEncounter>[],
    conditions: [] as ReturnType<typeof mapCondition>[],
    allergies: [] as ReturnType<typeof mapAllergy>[],
    medications: [] as ReturnType<typeof mapMedication>[],
    observations: [] as ReturnType<typeof mapObservations>,
    skipped: {} as Record<string, number>,
  };
  const seen = new Set<string>();
  function checkPatient(ref: z.infer<typeof reference>) {
    if (link(ref, 'Patient') !== patient.sourceRef) invalid();
  }
  for (const entry of entries) {
    const { resource, resourceType, id } = entry;
    if (!supported.has(resourceType)) {
      const type = skippedTypes.has(resourceType) ? resourceType : 'Other';
      result.skipped[type] = (result.skipped[type] ?? 0) + 1;
      continue;
    }
    const key = `${resourceType}/${id}`;
    if (seen.has(key)) invalid();
    seen.add(key);
    switch (resourceType) {
      case 'Encounter': {
        const row = encounterSchema.parse(resource);
        checkPatient(row.subject);
        result.encounters.push(mapEncounter(row));
        break;
      }
      case 'Condition': {
        const row = conditionSchema.parse(resource);
        checkPatient(row.subject);
        result.conditions.push(mapCondition(row));
        break;
      }
      case 'AllergyIntolerance': {
        const row = allergySchema.parse(resource);
        checkPatient(row.patient);
        result.allergies.push(mapAllergy(row));
        break;
      }
      case 'MedicationRequest': {
        const row = medicationSchema.parse(resource);
        checkPatient(row.subject);
        result.medications.push(mapMedication(row, medications));
        break;
      }
      case 'Observation': {
        const row = observationSchema.parse(resource);
        checkPatient(row.subject);
        result.observations.push(...mapObservations(row));
        break;
      }
    }
  }
  const encounters = new Set(result.encounters.map(({ sourceRef }) => sourceRef));
  if (
    [...result.conditions, ...result.medications, ...result.observations].some(
      ({ encounterRef }) => encounterRef && !encounters.has(encounterRef),
    )
  )
    invalid();
  return result;
}

export type SyntheaBundle = ReturnType<typeof mapBundle>;
