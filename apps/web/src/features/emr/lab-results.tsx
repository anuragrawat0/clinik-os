'use client';

import { useMutation } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useHydrated } from '@/components/auth/use-hydrated';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { LoadError, textField } from '@/features/m1/ui';
import { apiClient } from '@/lib/api-client/client';
import { resourceData } from '@/lib/api-client/problems';
import type { components } from '@/lib/api-client/schema';
import { useSingleFlightSubmit } from '@/lib/use-single-flight-submit';
import { clinicalParams, clinicalTime, encounterPath } from './emr-data';

type Observation = components['schemas']['ObservationDto'];
type LabResultInput = components['schemas']['LabResultInputDto'];
const filePath = '/api/v1/orgs/{orgId}/files/{id}';
const resultPath = `${encounterPath}/lab-orders/{orderId}/tests/{testId}/results` as const;
const interpretations = ['normal', 'low', 'high', 'critical', 'abnormal'] as const;
class UploadError extends Error {}

function storageUrl(url: string) {
  if (!url.startsWith('/storage/')) throw new Error('Storage returned an invalid link.');
  return url;
}

export function DownloadLabReport({ orgId, fileId }: { orgId: string; fileId: string }) {
  const run = useSingleFlightSubmit();
  const download = useMutation({
    mutationFn: async () =>
      resourceData(
        await apiClient.GET(`${filePath}/download`, { params: clinicalParams(orgId, fileId) }),
      ),
    onSuccess: ({ url }) => {
      const link = document.createElement('a');
      link.href = storageUrl(url);
      link.download = '';
      link.referrerPolicy = 'no-referrer';
      link.click();
    },
  });
  return (
    <span>
      <Button
        type="button"
        tone="quiet"
        disabled={download.isPending}
        onClick={() => void run(() => download.mutateAsync())}
      >
        Download lab report
      </Button>
      {download.isError && <LoadError error={download.error} />}
    </span>
  );
}

function uploadBytes(url: string, file: File, progress: (percent: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('PUT', storageUrl(url));
    request.timeout = 120_000;
    request.setRequestHeader('Content-Type', file.type);
    request.upload.onprogress = ({ loaded, total, lengthComputable }) => {
      if (lengthComputable) progress(Math.floor((loaded * 100) / total));
    };
    const failed = () => reject(new UploadError('The file upload failed. Try again.'));
    request.onload = () => (request.status >= 200 && request.status < 300 ? resolve() : failed());
    request.onerror = failed;
    request.ontimeout = failed;
    request.send(file);
  });
}

async function uploadReport(
  orgId: string,
  id: string,
  file: File,
  progress: (value: number) => void,
) {
  const contentType = file.type;
  if (
    contentType !== 'application/pdf' &&
    contentType !== 'image/png' &&
    contentType !== 'image/jpeg'
  ) {
    throw new UploadError('Choose a PDF, PNG or JPEG file.');
  }
  if (file.size < 1 || file.size > 20 * 1024 * 1024)
    throw new UploadError('Choose a file between 1 byte and 20 MB.');
  const bytes = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  const sha256 = Array.from(new Uint8Array(bytes), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  const upload = resourceData(
    await apiClient.POST(`${encounterPath}/files`, {
      params: clinicalParams(orgId, id),
      body: { originalName: file.name, contentType, sizeBytes: file.size, sha256 },
    }),
  );
  progress(0);
  await uploadBytes(upload.url, file, progress);
  progress(100);
  const confirmation = resourceData(
    await apiClient.POST(`${filePath}/confirm`, { params: clinicalParams(orgId, upload.id) }),
  );
  if (confirmation.status !== 'available')
    throw new UploadError(
      'Upload rejected. Check that the file contents match the selected file type.',
    );
  return upload.id;
}

type TestProps = {
  orgId: string;
  id: string;
  orderId: string;
  testId: string;
  reload: () => Promise<unknown>;
};

function ResultForm({
  orgId,
  id,
  orderId,
  testId,
  result,
  reload,
  close,
}: TestProps & { result?: Observation; close: () => void }) {
  const run = useSingleFlightSubmit();
  const hydrated = useHydrated();
  const [progress, setProgress] = useState<number>();
  const uploaded = useRef<string>(undefined);
  const save = useMutation({
    gcTime: 0,
    mutationFn: async (data: FormData) => {
      const text = (key: string) => textField(data, key) || undefined;
      const selected = data.get('report');
      let fileId = result?.fileId ?? undefined;
      if (selected instanceof File && selected.size) {
        uploaded.current ??= await uploadReport(orgId, id, selected, setProgress);
        fileId = uploaded.current;
      }
      const body: LabResultInput = {
        valueNumeric: text('valueNumeric'),
        valueText: text('valueText'),
        unit: text('unit'),
        referenceLow: text('referenceLow'),
        referenceHigh: text('referenceHigh'),
        interpretation: interpretations.find((option) => option === text('interpretation')),
        fileId,
      };
      const path = { orgId, id, orderId, testId };
      return result
        ? resourceData(
            await apiClient.POST(`${resultPath}/{resultId}/correct`, {
              params: { path: { ...path, resultId: result.id } },
              body: { ...body, reason: textField(data, 'reason') },
            }),
          )
        : resourceData(await apiClient.POST(resultPath, { params: { path }, body }));
    },
    onSuccess: async () => {
      close();
      await reload();
    },
    onSettled: () => setProgress(undefined),
  });
  const fields = [
    { name: 'valueNumeric', label: 'Numeric result', value: result?.valueNumeric },
    { name: 'valueText', label: 'Text result', value: result?.valueText, max: 2000 },
    { name: 'unit', label: 'Unit', value: result?.unit, max: 32 },
    { name: 'referenceLow', label: 'Reference low', value: result?.referenceLow },
    { name: 'referenceHigh', label: 'Reference high', value: result?.referenceHigh },
  ];
  return (
    <form
      method="post"
      autoComplete="off"
      className="grid gap-3 rounded-md border border-border p-3"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        if (hydrated) void run(() => save.mutateAsync(data));
      }}
    >
      {fields.map(({ name, label, value, max }) => (
        <FormField key={name} label={label}>
          {(props) => (
            <Input
              {...props}
              name={name}
              defaultValue={value ?? ''}
              maxLength={max ?? 28}
              inputMode={max ? undefined : 'decimal'}
              disabled={save.isPending}
            />
          )}
        </FormField>
      ))}
      <FormField label="Interpretation">
        {(props) => (
          <Select
            {...props}
            name="interpretation"
            defaultValue={result?.interpretation ?? ''}
            disabled={save.isPending}
          >
            <option value="">Select interpretation</option>
            {interpretations.map((option) => (
              <option key={option}>{option}</option>
            ))}
          </Select>
        )}
      </FormField>
      <FormField label="Lab report (PDF, PNG or JPEG)">
        {(props) => (
          <Input
            {...props}
            type="file"
            name="report"
            accept="application/pdf,image/png,image/jpeg"
            disabled={save.isPending}
            onChange={() => {
              uploaded.current = undefined;
            }}
          />
        )}
      </FormField>
      {progress !== undefined && (
        <div className="grid gap-1">
          <progress aria-label="Lab report upload" max={100} value={progress} />
          <span role="status">
            {progress === 100 ? 'Verifying file' : `Uploading ${progress}%`}
          </span>
        </div>
      )}
      {result && (
        <FormField label="Correction reason">
          {(props) => (
            <Input {...props} name="reason" required maxLength={1000} disabled={save.isPending} />
          )}
        </FormField>
      )}
      {save.isError &&
        (save.error instanceof UploadError ? (
          <p role="alert">{save.error.message}</p>
        ) : (
          <LoadError error={save.error} />
        ))}
      <div className="flex gap-2">
        <Button type="submit" disabled={!hydrated || save.isPending}>
          {result ? 'Save corrected result' : 'Save result'}
        </Button>
        <Button type="button" tone="quiet" disabled={save.isPending} onClick={close}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

export function ResultDetails({
  result,
  orgId,
  timezone,
}: {
  result: Observation;
  orgId: string;
  timezone: string;
}) {
  return (
    <div className="grid gap-1">
      <p>
        {[result.valueNumeric, result.valueText].filter((value) => value !== null).join(' · ')}{' '}
        {result.unit}
        {result.interpretation && <> · {result.interpretation}</>}
      </p>
      {(result.referenceLow !== null || result.referenceHigh !== null) && (
        <p>
          Reference range {result.referenceLow ?? '—'} to {result.referenceHigh ?? '—'}
        </p>
      )}
      <span>
        {result.status === 'entered_in_error'
          ? 'Entered in error'
          : result.releasedAt
            ? 'Released'
            : 'Unreleased'}{' '}
        · {clinicalTime(result.effectiveAt, timezone)}
      </span>
      {result.errorReason && <p>{result.errorReason}</p>}
      {result.fileId && <DownloadLabReport orgId={orgId} fileId={result.fileId} />}
    </div>
  );
}

export function TestResults({
  results,
  pending,
  writable,
  timezone,
  ...props
}: TestProps & {
  results: Observation[];
  pending: boolean;
  writable: boolean;
  timezone: string;
}) {
  const { orgId, id, orderId, testId, reload } = props;
  const [editor, setEditor] = useState<Observation | 'new'>();
  const run = useSingleFlightSubmit();
  const release = useMutation({
    gcTime: 0,
    mutationFn: async (resultId: string) =>
      resourceData(
        await apiClient.POST(`${resultPath}/{resultId}/release`, {
          params: { path: { orgId, id, orderId, testId, resultId } },
        }),
      ),
    onSuccess: reload,
  });
  return (
    <div className="grid gap-2">
      {results.map((result) => (
        <div key={result.id} className="grid gap-1">
          <ResultDetails result={result} orgId={orgId} timezone={timezone} />
          {writable && result.status !== 'entered_in_error' && (
            <div className="flex gap-2">
              {!result.releasedAt && (
                <Button
                  type="button"
                  tone="quiet"
                  disabled={release.isPending || !!editor}
                  onClick={() => void run(() => release.mutateAsync(result.id))}
                >
                  Release result
                </Button>
              )}
              <Button
                type="button"
                tone="quiet"
                disabled={release.isPending || !!editor}
                onClick={() => setEditor(result)}
              >
                Enter error and correct
              </Button>
            </div>
          )}
        </div>
      ))}
      {release.isError && <LoadError error={release.error} />}
      {writable && pending && !editor && (
        <Button type="button" tone="quiet" onClick={() => setEditor('new')}>
          Enter result
        </Button>
      )}
      {writable && editor && (
        <ResultForm
          key={editor === 'new' ? editor : editor.id}
          {...props}
          result={editor === 'new' ? undefined : editor}
          close={() => setEditor(undefined)}
        />
      )}
    </div>
  );
}
