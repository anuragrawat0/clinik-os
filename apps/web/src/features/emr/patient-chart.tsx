'use client';

import Link from 'next/link';
import { useInfiniteQuery, useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useHydrated } from '@/components/auth/use-hydrated';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { useOrganization } from '@/features/m1/clinic-data';
import { hasPermission } from '@/features/m1/permissions';
import { KeptRows } from '@/features/m1/kept-rows';
import { useRowScope } from '@/features/m1/row-scope';
import { clinicPath, useClinic } from '@/features/m1/shell';
import {
  BackLink,
  Heading,
  LoadError,
  LoadMore,
  ReadError,
  Unavailable,
  textField,
} from '@/features/m1/ui';
import { usePatient } from '@/features/patients/patient-data';
import { apiClient } from '@/lib/api-client/client';
import { isProblem, resourceData } from '@/lib/api-client/problems';
import type { components } from '@/lib/api-client/schema';
import { useSingleFlightSubmit } from '@/lib/use-single-flight-submit';
import { cn } from '@/lib/utils';
import {
  clinicalParams,
  clinicalTime,
  emrKey,
  patientPath,
  useChart,
  useOlderLabs,
  useOlderVisits,
  type Allergy,
  type Chart,
  type ChartSource,
} from './emr-data';
import { MedicationList } from './encounter-orders';
import { DiagnosisActions } from './diagnosis-actions';
import { PatientIdentity } from './patient-identity';
import { ResultDetails } from './lab-results';

const categoryOptions = {
  food: 'Food',
  medication: 'Medication',
  environment: 'Environment',
  biologic: 'Biologic',
} as const;
const criticalityOptions = {
  low: 'Low',
  high: 'High',
  unable_to_assess: 'Unable to assess',
} as const;
const statusOptions = {
  active: 'Active',
  inactive: 'Inactive',
  resolved: 'Resolved',
  entered_in_error: 'Entered in error',
} as const;
type AllergyInput = components['schemas']['AllergyInputDto'];

function optionValue<T extends string>(values: Record<T, string>, form: FormData, name: string) {
  return (Object.keys(values) as T[]).find((value) => value === textField(form, name));
}

function EnumField({
  label,
  name,
  options,
  value,
  optional = false,
}: {
  label: string;
  name: string;
  options: Record<string, string>;
  value?: string | null;
  optional?: boolean;
}) {
  return (
    <FormField label={label}>
      {(props) => (
        <Select {...props} name={name} defaultValue={value ?? ''}>
          {optional && <option value="">Unspecified</option>}
          {Object.entries(options).map(([key, text]) => (
            <option key={key} value={key}>
              {text}
            </option>
          ))}
        </Select>
      )}
    </FormField>
  );
}

function AllergyForm({
  initial,
  onSave,
  onCancel,
  busy,
}: {
  initial?: Allergy;
  onSave: (input: AllergyInput) => void;
  onCancel: () => void;
  busy: boolean;
}) {
  const hydrated = useHydrated();
  return (
    <form
      method="post"
      autoComplete="off"
      className="grid gap-3"
      aria-label={initial ? 'Edit allergy' : 'Add allergy'}
      onSubmit={(event) => {
        event.preventDefault();
        if (!hydrated || busy) return;
        const form = new FormData(event.currentTarget);
        onSave({
          substanceDisplay: textField(form, 'substance'),
          reaction: textField(form, 'reaction') || null,
          category: optionValue(categoryOptions, form, 'category') ?? null,
          criticality: optionValue(criticalityOptions, form, 'criticality') ?? null,
          status: optionValue(statusOptions, form, 'status'),
        });
      }}
    >
      <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
        <FormField label="Allergen">
          {(props) => (
            <Input
              {...props}
              name="substance"
              required
              maxLength={300}
              defaultValue={initial?.substanceDisplay}
            />
          )}
        </FormField>
        <FormField label="Reaction">
          {(props) => (
            <Input
              {...props}
              name="reaction"
              maxLength={1000}
              defaultValue={initial?.reaction ?? ''}
            />
          )}
        </FormField>
        <EnumField
          name="category"
          label="Category"
          options={categoryOptions}
          value={initial?.category}
          optional
        />
        <EnumField
          name="criticality"
          label="Criticality"
          options={criticalityOptions}
          value={initial?.criticality}
          optional
        />
        <EnumField
          name="status"
          label="Allergy status"
          options={statusOptions}
          value={initial?.status ?? 'active'}
        />
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={!hydrated || busy}>
          Save allergy
        </Button>
        <Button type="button" tone="quiet" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function Allergies({
  orgId,
  id,
  allergies,
  reload,
  canEdit,
}: {
  orgId: string;
  id: string;
  allergies: Allergy[];
  reload: () => Promise<unknown>;
  canEdit: boolean;
}) {
  const params = clinicalParams(orgId, id);
  const run = useSingleFlightSubmit();
  const [editing, setEditing] = useState<Allergy | 'new'>();
  const save = useMutation({
    gcTime: 0,
    mutationFn: async (body: AllergyInput) =>
      resourceData(
        editing && editing !== 'new'
          ? await apiClient.PATCH(`${patientPath}/allergies/{allergyId}`, {
              params: { path: { ...params.path, allergyId: editing.id } },
              body,
            })
          : await apiClient.POST(`${patientPath}/allergies`, { params, body }),
      ),
    onSuccess: async () => {
      setEditing(undefined);
      await reload();
    },
  });
  const active = allergies.filter(({ status }) => status === 'active');
  return (
    <>
      <aside
        aria-label="Allergy banner"
        className={
          active.length
            ? 'grid gap-2 rounded-xl bg-warning p-4 text-warning-foreground sm:px-[22px]'
            : 'rounded-xl bg-card p-4 sm:px-[22px]'
        }
      >
        <strong>{active.length ? 'Active allergies' : 'No active allergies recorded'}</strong>
        {!!active.length && (
          <ul className="grid gap-1">
            {active.map((item) => (
              <li key={item.id} className="break-words">
                {item.substanceDisplay}
                {item.criticality === 'high' && ' · High criticality'}
                {item.reaction && <> · {item.reaction}</>}
              </li>
            ))}
          </ul>
        )}
      </aside>
      <Card className="grid gap-3">
        <CardTitle>Allergy history</CardTitle>
        {!!allergies.length && (
          <ul className="grid divide-y divide-border">
            {allergies.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="break-words">
                  {item.substanceDisplay} · {statusOptions[item.status]}
                </span>
                {canEdit && (
                  <Button
                    type="button"
                    tone="quiet"
                    disabled={save.isPending || !!editing}
                    onClick={() => setEditing(item)}
                  >
                    Edit allergy
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {!allergies.length && <p className="text-muted-foreground">No allergies recorded.</p>}
        {canEdit &&
          (editing ? (
            <AllergyForm
              key={editing === 'new' ? 'new' : editing.id}
              initial={editing === 'new' ? undefined : editing}
              onSave={(value) => void run(() => save.mutateAsync(value))}
              onCancel={() => {
                save.reset();
                setEditing(undefined);
              }}
              busy={save.isPending}
            />
          ) : (
            <Button
              type="button"
              tone="quiet"
              className="justify-self-start"
              onClick={() => setEditing('new')}
            >
              Add allergy
            </Button>
          ))}
        {save.isError && <LoadError error={save.error} />}
      </Card>
    </>
  );
}

const resources: Record<string, string> = {
  chart: 'Patient chart',
  encounter: 'Encounter',
  soap_note: 'SOAP history',
  diagnosis: 'Diagnoses',
  prescription: 'Prescriptions',
  lab_order: 'Lab orders',
  lab_status: 'Lab status',
  visit_summary: 'Visit summary',
  file_download: 'File download',
  open_visits: 'Open visits',
  profile: 'Portal profile',
  slots: 'Appointment times',
  appointments: 'Appointments',
  visits: 'Visit history',
  diagnoses: 'Diagnoses',
  prescriptions: 'Prescriptions',
  labs: 'Lab results',
  lab_report: 'Lab report',
  invoices: 'Invoices',
  invoice: 'Invoice',
  video_session: 'Video visit',
  video_chat: 'Consultation chat',
  consultation_messages: 'Consultation chat',
};

type AccessItem = components['schemas']['AuditLogPageDto']['items'][number];

const times = (count: number) => `${count} ${count === 1 ? 'time' : 'times'}`;

function groupAccess(items: AccessItem[]) {
  const groups: {
    first: AccessItem;
    last: AccessItem;
    resources: Set<string>;
    count: number;
    denied: number;
  }[] = [];
  for (const item of items) {
    const previous = groups.at(-1);
    const resource = resources[item.resourceType] ?? 'Clinical record';
    if (
      previous &&
      item.actorUserId &&
      previous.first.actorUserId === item.actorUserId &&
      previous.first.actorLabel === item.actorLabel &&
      Date.parse(previous.first.occurredAt) - Date.parse(item.occurredAt) <= 10 * 60 * 1000
    ) {
      previous.last = item;
      previous.resources.add(resource);
      previous.count++;
      previous.denied += Number(item.outcome === 'denied');
    } else {
      groups.push({
        first: item,
        last: item,
        resources: new Set([resource]),
        count: 1,
        denied: Number(item.outcome === 'denied'),
      });
    }
  }
  return groups;
}

function AccessPanel({ orgId, patientId }: { orgId: string; patientId: string }) {
  const org = useOrganization(orgId);
  const timezone = org.data?.defaultTimezone ?? 'UTC';
  const [filter, setFilter] = useState('clinical.read');
  const audit = useInfiniteQuery({
    queryKey: [...emrKey(orgId), 'access', patientId, filter],
    gcTime: 0,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }) => {
      const result = await apiClient.GET('/api/v1/orgs/{orgId}/audit-logs', {
        params: {
          path: { orgId },
          query: {
            patientId,
            ...(filter === 'all' ? { clinicalReads: 'all' as const } : { action: filter }),
            cursor: pageParam,
          },
        },
        signal,
      });
      return resourceData(result);
    },
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const items = audit.data?.pages.flatMap((page) => page.items) ?? [];
  const missing = isProblem(audit.error, 'NOT_FOUND');
  const scope = useRowScope(patientId);
  const none = (
    <p className="text-muted-foreground">
      {filter === 'clinical.read.denied'
        ? 'No denied clinical reads recorded.'
        : 'No clinical reads recorded.'}
    </p>
  );
  return (
    <Card className="grid gap-3" aria-label="Who accessed this record">
      <FormField label="Clinical access filter">
        {(props) => (
          <Select {...props} value={filter} onChange={(event) => setFilter(event.target.value)}>
            <option value="all">All</option>
            <option value="clinical.read">Opened</option>
            <option value="clinical.read.denied">Blocked</option>
          </Select>
        )}
      </FormField>
      <p className="text-muted-foreground">Clinic time zone · {timezone}</p>
      {missing ? (
        none
      ) : (
        <KeptRows
          scope={scope}
          queries={[audit]}
          loading="Loading clinical access history"
          className="grid gap-3"
        >
          {audit.data && (
            <>
              {audit.isSuccess && !items.length && none}
              <ul className="grid divide-y divide-border">
                {groupAccess(items).map(({ first, last, resources, count, denied }) => (
                  <li
                    key={first.id}
                    className="grid gap-1 py-2.5 first:pt-0 last:pb-0 sm:grid-cols-3"
                  >
                    <strong>
                      {first.actorLabel === 'Patient (self)'
                        ? first.actorLabel
                        : (first.actorName ?? 'Clinic member')}
                    </strong>
                    <span>
                      {[
                        [...resources].join(', '),
                        count > denied && `Opened ${times(count - denied)}`,
                        denied > 0 && `Blocked ${times(denied)}`,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                    <span>
                      <time dateTime={last.occurredAt}>
                        {clinicalTime(last.occurredAt, timezone)}
                      </time>
                      {last.occurredAt !== first.occurredAt && (
                        <>
                          {' '}
                          –{' '}
                          <time dateTime={first.occurredAt}>
                            {clinicalTime(first.occurredAt, timezone)}
                          </time>
                        </>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
              {audit.hasNextPage && (
                <LoadMore
                  busy={audit.isFetchingNextPage}
                  error={audit.isFetchNextPageError ? audit.error : undefined}
                  load={() => void audit.fetchNextPage()}
                />
              )}
            </>
          )}
        </KeptRows>
      )}
    </Card>
  );
}

/** Says whether the list above is complete, and reads the next page of older records. */
function OlderRecords({
  older,
  shown,
  latest,
  what,
  action,
}: {
  older: Pick<ReturnType<typeof useOlderLabs>, 'paged' | 'hasMore' | 'busy' | 'error' | 'load'>;
  shown: number;
  latest: string;
  what: string;
  action: string;
}) {
  if (!older.paged) return null;
  return (
    <div className="grid justify-items-start gap-2 border-0 border-t border-solid border-border pt-3">
      <p role="status" className="font-medium">
        {older.hasMore
          ? `Showing the latest ${shown} ${latest}. Older ${what} exist.`
          : `All ${shown} ${latest} are shown.`}
      </p>
      {older.error && <ReadError error={older.error} />}
      {older.hasMore && (
        <Button type="button" tone="quiet" disabled={older.busy} onClick={older.load}>
          {older.busy ? 'Loading…' : action}
        </Button>
      )}
    </div>
  );
}

export function ChartContent({
  chart,
  revision,
  orgId,
  source,
  reload,
  audit,
}: {
  chart: Chart;
  /** When this chart was read. Older records loaded for an earlier read are dropped. */
  revision: number;
  orgId: string;
  source: ChartSource;
  reload: () => Promise<unknown>;
  audit: boolean;
}) {
  const { patientId } = source;
  const { membership, roles } = useClinic();
  const base = clinicPath(membership.organizationSlug);
  const olderLabs = useOlderLabs(orgId, source, {
    firstCursor: chart.labsNextCursor,
    revision,
  });
  const olderVisits = useOlderVisits(orgId, source, {
    firstCursor: chart.timelineNextCursor,
    revision,
  });
  const labs = [...(chart.labs ?? []), ...olderLabs.items];
  const timeline = [...chart.timeline, ...olderVisits.items];
  const systolic = chart.vitals?.find((vital) => vital.code === '8480-6');
  const diastolic = chart.vitals?.find((vital) => vital.code === '8462-4');
  const bloodPressure =
    systolic && diastolic && systolic.effectiveAt === diastolic.effectiveAt
      ? { systolic, diastolic }
      : null;
  const vitals = (chart.vitals ?? []).filter(
    (vital) => !bloodPressure || (vital !== systolic && vital !== diastolic),
  );
  return (
    <>
      {patientId && (
        <>
          <BackLink href={`${base}/patients/${patientId}`}>Patient profile</BackLink>
          <Heading title="Patient chart" detail={<PatientIdentity patient={chart} />} />
        </>
      )}
      <div
        className={cn(
          'grid grid-cols-[minmax(0,1fr)] items-start gap-4',
          patientId && 'xl:grid-cols-2 xl:[&>:first-child]:col-span-2',
        )}
      >
        <Allergies
          orgId={orgId}
          id={patientId ?? ''}
          allergies={chart.allergies}
          reload={reload}
          canEdit={!!patientId && hasPermission(roles, 'clinical.allergy.write')}
        />
        <Card className="grid gap-3">
          <CardTitle>Problems</CardTitle>
          {chart.problems.length ? (
            <ul className="grid divide-y divide-border">
              {chart.problems.map((problem) => (
                <li key={problem.id} className="grid gap-2.5 py-3 first:pt-0 last:pb-0">
                  <span className="font-medium wrap-anywhere">
                    {problem.display} ({problem.code}) ·{' '}
                    {problem.clinicalStatus === 'resolved' ? 'Resolved' : problem.clinicalStatus}
                  </span>
                  {patientId && problem.canCorrect && problem.encounterId && (
                    <DiagnosisActions
                      orgId={orgId}
                      encounterId={problem.encounterId}
                      diagnosis={problem}
                      reload={reload}
                    />
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">No problems recorded.</p>
          )}
        </Card>
        <Card className="grid gap-3">
          <CardTitle>Active medications</CardTitle>
          {chart.medications.length ? (
            chart.medications.map((medication) => (
              <MedicationList key={medication.id} items={medication.items} />
            ))
          ) : (
            <p className="text-muted-foreground">No active medications recorded.</p>
          )}
        </Card>
        <Card className="grid gap-3">
          <CardTitle>Labs</CardTitle>
          {labs.length ? (
            <ul className="grid divide-y divide-border">
              {labs.map((result) => (
                <li key={result.id} className="grid gap-1 py-3 first:pt-0 last:pb-0">
                  <strong>{result.display}</strong>
                  <ResultDetails
                    result={result}
                    orgId={orgId}
                    timezone={result.timezone ?? chart.timezone}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">No lab results.</p>
          )}
          <OlderRecords
            older={olderLabs}
            shown={labs.length}
            latest="lab results"
            what="results"
            action="Show older results"
          />
        </Card>
        <Card className="grid gap-3">
          <CardTitle>Vitals</CardTitle>
          {vitals.length || bloodPressure ? (
            <ul className="grid divide-y divide-border">
              {bloodPressure && (
                <li className="py-2.5 first:pt-0 last:pb-0">
                  <strong>Blood pressure</strong> · {bloodPressure.systolic.valueNumeric}/
                  {bloodPressure.diastolic.valueNumeric} {bloodPressure.systolic.unit}
                  {' · '}
                  {clinicalTime(
                    bloodPressure.systolic.effectiveAt,
                    bloodPressure.systolic.timezone ?? chart.timezone,
                  )}
                </li>
              )}
              {vitals.map((vital) => (
                <li key={vital.id} className="py-2.5 first:pt-0 last:pb-0">
                  <strong>{vital.display}</strong> · {vital.valueNumeric ?? vital.valueText}{' '}
                  {vital.unit}
                  {' · '}
                  {clinicalTime(vital.effectiveAt, vital.timezone ?? chart.timezone)}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">No vitals recorded.</p>
          )}
        </Card>
        <Card className="grid gap-3">
          <CardTitle>Encounter timeline</CardTitle>
          {timeline.length ? (
            <ul className="grid divide-y divide-border">
              {timeline.map((visit) => (
                <li
                  key={visit.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-2"
                >
                  {patientId ? (
                    <Link
                      className="inline-flex min-h-11 items-center font-semibold text-primary hover:underline"
                      href={`${base}/encounters/${visit.id}`}
                    >
                      {clinicalTime(visit.startedAt, visit.timezone ?? chart.timezone)}
                    </Link>
                  ) : (
                    <span>{clinicalTime(visit.startedAt, visit.timezone ?? chart.timezone)}</span>
                  )}
                  <span>
                    {visit.encounterType === 'in_person'
                      ? 'In person'
                      : visit.encounterType === 'video'
                        ? 'Video'
                        : 'Imported'}{' '}
                    · {visit.status}
                    {visit.externalFacilityName && <> · {visit.externalFacilityName}</>}
                    {visit.externalProviderName && <> · {visit.externalProviderName}</>}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">No encounters recorded.</p>
          )}
          <OlderRecords
            older={olderVisits}
            shown={timeline.length}
            latest="visits"
            what="visits"
            action="Show older visits"
          />
        </Card>
        {audit && patientId && (
          <div className="min-w-0 xl:col-span-2">
            <AccessPanel orgId={orgId} patientId={patientId} />
          </div>
        )}
      </div>
    </>
  );
}

function DoctorChart({
  orgId,
  patientId,
  audit,
}: {
  orgId: string;
  patientId: string;
  audit: boolean;
}) {
  const chart = useChart(orgId, patientId);
  if (chart.isPending) return <LoadingSkeleton label="Loading patient chart" />;
  if (chart.isError && !chart.data) return <ReadError error={chart.error} />;
  return (
    chart.data && (
      <ChartContent
        chart={chart.data}
        revision={chart.dataUpdatedAt}
        orgId={orgId}
        source={{ patientId }}
        reload={chart.refetch}
        audit={audit}
      />
    )
  );
}

function AccessContent({
  orgId,
  patientId,
  mrn,
}: {
  orgId: string;
  patientId: string;
  mrn: string;
}) {
  const base = clinicPath(useClinic().membership.organizationSlug);
  return (
    <>
      <BackLink href={`${base}/patients/${patientId}`}>Patient profile</BackLink>
      <Heading title="Record access" detail={<p className="text-muted-foreground">{mrn}</p>} />
      <AccessPanel orgId={orgId} patientId={patientId} />
    </>
  );
}

function RecordAccess({ orgId, patientId }: { orgId: string; patientId: string }) {
  const patient = usePatient(orgId, patientId);
  if (patient.isPending) return <LoadingSkeleton label="Loading patient record" />;
  if (patient.isError) return <ReadError error={patient.error} />;
  return <AccessContent orgId={orgId} patientId={patientId} mrn={patient.data.mrn} />;
}

export function PatientChart({ patientId }: { patientId: string }) {
  const { membership, roles, user } = useClinic();
  const orgId = membership.organizationId;
  const audit = hasPermission(roles, 'audit.read');
  if (user.isPlatformAdmin) return <Unavailable />;
  if (hasPermission(roles, 'clinical.read'))
    return <DoctorChart orgId={orgId} patientId={patientId} audit={audit} />;
  return audit ? <RecordAccess orgId={orgId} patientId={patientId} /> : <Unavailable />;
}
