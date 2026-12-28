'use client';
import { useQuery, useMutation } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { ResultLabel, resultValue } from '@/features/emr/result-value';
import { LoadError, useSingleFlightSubmit } from '@/features/m1/ui';
import { apiClient } from '@/lib/api-client/client';
import { resourceData } from '@/lib/api-client/problems';
import { options, Results, sectionTitle, when, type Schema } from './common';

function Diagnosis({ row }: { row: Schema['PortalDiagnosisDto'] }) {
  return (
    <p>
      {row.display} ({row.code}) · {row.clinicalStatus}
      {row.onsetDate && ' · ' + row.onsetDate}
    </p>
  );
}
function Prescription({
  row,
  timezone,
}: {
  timezone: string;
  row: Schema['PortalPrescriptionDto'];
}) {
  return (
    <div className="grid gap-2">
      <p className="font-semibold">
        Signed {when(row.signedAt, timezone)} · {row.status}
      </p>
      {row.items.map((item, index) => (
        <div key={index} className="rounded-lg bg-panel p-3.5">
          <strong>{item.medication}</strong>
          <p>
            {[
              item.dose,
              item.route,
              item.frequency,
              item.durationDays && item.durationDays + ' days',
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <p className="whitespace-pre-wrap">{item.instructions}</p>
          <p className="text-sm text-muted-foreground">
            {item.quantity && 'Quantity ' + item.quantity + ' · '}Refills {item.refills}
          </p>
        </div>
      ))}
    </div>
  );
}
export function Records({ patientId, timezone }: { timezone: string; patientId: string }) {
  const params = { path: { patientId } };
  const key = ['portal', patientId];
  const visits = useQuery({
    ...options,
    queryKey: [...key, 'visits'],
    queryFn: async ({ signal }) =>
      resourceData(
        await apiClient.GET('/api/v1/portal/profiles/{patientId}/visits', { params, signal }),
      ),
  });
  const dx = useQuery({
    ...options,
    queryKey: [...key, 'diagnoses'],
    queryFn: async ({ signal }) =>
      resourceData(
        await apiClient.GET('/api/v1/portal/profiles/{patientId}/diagnoses', { params, signal }),
      ),
  });
  const rx = useQuery({
    ...options,
    queryKey: [...key, 'prescriptions'],
    queryFn: async ({ signal }) =>
      resourceData(
        await apiClient.GET('/api/v1/portal/profiles/{patientId}/prescriptions', {
          params,
          signal,
        }),
      ),
  });
  return (
    <>
      <CardTitle className={sectionTitle}>Visit history</CardTitle>
      <Results query={visits} empty="No completed visits yet.">
        {(rows) =>
          rows.map((v, index) => (
            <Card key={index} className="grid gap-3 p-[18px]">
              <h3 className="text-lg leading-6 text-balance">
                {when(v.startedAt, v.timezone ?? timezone)}
              </h3>
              <p className="text-muted-foreground">
                {v.visitType
                  ? [v.branch, v.doctor, v.visitType === 'video' ? 'Video' : 'In person'].join(
                      ' · ',
                    )
                  : v.facility}
              </p>
              {v.patientSummary && (
                <p className="rounded-lg bg-secondary p-3.5 text-secondary-foreground whitespace-pre-wrap">
                  {v.patientSummary}
                </p>
              )}
              {v.diagnoses.map((d, i) => (
                <Diagnosis key={i} row={d} />
              ))}
              {v.prescriptions?.map((r, i) => (
                <Prescription key={i} row={r} timezone={v.timezone ?? timezone} />
              ))}
            </Card>
          ))
        }
      </Results>
      <CardTitle className={sectionTitle}>Diagnoses</CardTitle>
      <Results query={dx} empty="No confirmed diagnoses.">
        {(rows) => (
          <Card className="grid gap-2 p-[18px]">
            {rows.map((d, i) => (
              <Diagnosis row={d} key={i} />
            ))}
          </Card>
        )}
      </Results>
      <CardTitle className={sectionTitle}>Prescriptions</CardTitle>
      <Results query={rx} empty="No signed prescriptions.">
        {(rows) =>
          rows.map((r, i) => (
            <Card key={i} className="p-[18px]">
              <Prescription row={r} timezone={timezone} />
            </Card>
          ))
        }
      </Results>
    </>
  );
}

function Download({ patientId, id }: { patientId: string; id: string }) {
  const run = useSingleFlightSubmit();
  const download = useMutation({
    gcTime: 0,
    mutationFn: async () => {
      const { url } = resourceData(
        await apiClient.GET('/api/v1/portal/profiles/{patientId}/lab-results/{id}/download', {
          params: { path: { patientId, id } },
        }),
      );
      const target = new URL(url, window.location.origin);
      if (target.origin !== window.location.origin || !target.pathname.startsWith('/storage/'))
        throw new Error('Unavailable report');
      window.location.assign(target.href);
    },
  });
  return (
    <div className="col-span-2 grid gap-2">
      {download.error && <LoadError error={download.error} />}
      <Button
        disabled={download.isPending}
        tone="quiet"
        className="min-h-12 rounded-lg text-base sm:justify-self-start sm:px-6"
        onClick={() => void run(() => download.mutateAsync())}
      >
        Download report
      </Button>
    </div>
  );
}
export function Labs({
  patientId,
  timezone,
  latest = false,
}: {
  timezone: string;
  patientId: string;
  latest?: boolean;
}) {
  const labs = useQuery({
    ...options,
    queryKey: ['portal', patientId, 'labs'],
    queryFn: async ({ signal }) =>
      resourceData(
        await apiClient.GET('/api/v1/portal/profiles/{patientId}/lab-results', {
          params: { path: { patientId } },
          signal,
        }),
      ),
  });
  return (
    <>
      <CardTitle className={sectionTitle}>{latest ? 'Latest results' : 'Lab results'}</CardTitle>
      <Results query={labs} empty="No released lab results.">
        {(rows) =>
          rows.slice(0, latest ? 2 : undefined).map((lab, i) => (
            <Card
              key={i}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 p-[18px]"
            >
              <div>
                <strong>{lab.display}</strong>
                <p className="text-sm text-balance text-muted-foreground">
                  {when(lab.effectiveAt, timezone)}
                </p>
              </div>
              <div className="grid max-w-[40vw] justify-items-end gap-1">
                <p className="text-right text-lg font-semibold">{resultValue(lab)}</p>
                <ResultLabel value={lab.interpretation} />
              </div>
              {(lab.referenceLow || lab.referenceHigh) && (
                <p className="col-span-2 text-sm text-muted-foreground">
                  Reference range {lab.referenceLow ?? '—'} to {lab.referenceHigh ?? '—'}
                </p>
              )}
              {lab.reportId && <Download id={lab.reportId} patientId={patientId} />}
            </Card>
          ))
        }
      </Results>
    </>
  );
}
