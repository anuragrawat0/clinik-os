'use client';

import { labDecimal, labInterpretationConflict, labReferenceRangeInverted } from '@clinik/shared';
import { useMutation } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useHydrated } from '@/components/auth/use-hydrated';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { LoadError, Notice, textField } from '@/features/m1/ui';
import { apiClient } from '@/lib/api-client/client';
import { problemFieldErrors, problemMessage, resourceData } from '@/lib/api-client/problems';
import type { components } from '@/lib/api-client/schema';
import { useSingleFlightSubmit } from '@/lib/use-single-flight-submit';
import { clinicalParams, clinicalTime, encounterPath } from './emr-data';
import { ResultLabel, resultValue } from './result-value';

type Observation = components['schemas']['ObservationDto'];
type LabResultInput = components['schemas']['LabResultInputDto'];
const filePath = '/api/v1/orgs/{orgId}/files/{id}';
const resultPath = `${encounterPath}/lab-orders/{orderId}/tests/{testId}/results` as const;
const interpretations = ['normal', 'low', 'high', 'critical', 'abnormal'] as const;
class UploadError extends Error {}

const numericFields = ['valueNumeric', 'referenceLow', 'referenceHigh'] as const;
const resultFields = [
  ...numericFields,
  'valueText',
  'unit',
  'interpretation',
  'fileId',
  'reason',
] as const;
type ResultField = (typeof resultFields)[number];
type FieldErrors = Partial<Record<ResultField, string>>;

const invalidResultMessages: Readonly<Record<string, string>> = {
  INVALID_DECIMAL: 'Enter a decimal with up to 16 digits before and 10 after the decimal point.',
  RESULT_REQUIRED: 'Enter a numeric or text result, or attach a lab report.',
  INVALID_REFERENCE_RANGE: 'Reference high must be at least reference low.',
  INVALID_TEXT_RESULT: 'Enter a text result of up to 2,000 characters.',
  INVALID_UNIT: 'Enter a unit of up to 32 characters.',
  INVALID_INTERPRETATION: 'Choose a listed interpretation.',
  INVALID_LAB_REPORT: 'Select the lab report again.',
  INVALID_CORRECTION_REASON: 'Enter a correction reason of up to 1,000 characters.',
};

function validateResult(data: FormData, hasReport: boolean): FieldErrors {
  const errors: FieldErrors = {};
  for (const name of numericFields) {
    const value = textField(data, name);
    if (value && !labDecimal.test(value)) errors[name] = invalidResultMessages.INVALID_DECIMAL;
  }
  if (!textField(data, 'valueNumeric') && !textField(data, 'valueText') && !hasReport)
    errors.valueNumeric = invalidResultMessages.RESULT_REQUIRED;
  if (labReferenceRangeInverted(textField(data, 'referenceLow'), textField(data, 'referenceHigh')))
    errors.referenceHigh = invalidResultMessages.INVALID_REFERENCE_RANGE;
  return errors;
}

const conflictMessages = {
  below: 'below the reference range',
  within: 'within the reference range',
  above: 'above the reference range',
} as const;

/** What to say when the numbers and the chosen label disagree. It never blocks saving. */
function labelWarning(value: string, low: string, high: string, label: string) {
  const conflict = labInterpretationConflict(value, low, high, label);
  return (
    conflict &&
    `Check the interpretation: this result is ${conflictMessages[conflict]}, but “${label}” is selected. You can still save it.`
  );
}

function resultFieldErrors(error: unknown): FieldErrors {
  const fieldErrors = problemFieldErrors(error);
  return Object.fromEntries(
    resultFields.flatMap((field) => {
      const code = fieldErrors[field];
      return code && Object.hasOwn(invalidResultMessages, code)
        ? [[field, invalidResultMessages[code]]]
        : [];
    }),
  );
}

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
    const failed = () =>
      reject(
        new UploadError(
          request.status === 0 || request.status >= 500
            ? problemMessage({ code: 'STORAGE_UNAVAILABLE' })
            : 'The file upload failed. Try again.',
        ),
      );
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
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [warning, setWarning] = useState(() =>
    labelWarning(
      result?.valueNumeric ?? '',
      result?.referenceLow ?? '',
      result?.referenceHigh ?? '',
      result?.interpretation ?? '',
    ),
  );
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
    onError: (error) => setFieldErrors(resultFieldErrors(error)),
    onSettled: () => setProgress(undefined),
  });
  const fields: { name: ResultField; label: string; value?: string | null; max?: number }[] = [
    { name: 'valueNumeric', label: 'Numeric result', value: result?.valueNumeric },
    { name: 'valueText', label: 'Text result', value: result?.valueText, max: 2000 },
    { name: 'unit', label: 'Unit', value: result?.unit, max: 32 },
    { name: 'referenceLow', label: 'Reference low', value: result?.referenceLow },
    { name: 'referenceHigh', label: 'Reference high', value: result?.referenceHigh },
  ];

  function clearFieldError(name: ResultField) {
    setFieldErrors((errors) => ({
      ...errors,
      [name]: undefined,
      ...(name === 'referenceLow' &&
      errors.referenceHigh === invalidResultMessages.INVALID_REFERENCE_RANGE
        ? { referenceHigh: undefined }
        : {}),
      ...(errors.valueNumeric === invalidResultMessages.RESULT_REQUIRED &&
      (name === 'valueText' || name === 'fileId')
        ? { valueNumeric: undefined }
        : {}),
    }));
  }

  return (
    <form
      method="post"
      autoComplete="off"
      className="grid gap-3 rounded-lg bg-card p-4"
      onChange={(event) => {
        const data = new FormData(event.currentTarget);
        const [value, low, high, label] = [...numericFields, 'interpretation'].map((name) =>
          textField(data, name),
        ) as [string, string, string, string];
        setWarning(labelWarning(value, low, high, label));
      }}
      onSubmit={(event) => {
        event.preventDefault();
        if (!hydrated) return;
        const data = new FormData(event.currentTarget);
        const selected = data.get('report');
        const errors = validateResult(
          data,
          Boolean(result?.fileId || (selected instanceof File && selected.size)),
        );
        setFieldErrors(errors);
        if (Object.keys(errors).length) {
          save.reset();
          return;
        }
        void run(() => save.mutateAsync(data));
      }}
    >
      {fields.map(({ name, label, value, max }) => (
        <FormField key={name} label={label} error={fieldErrors[name]}>
          {(props) => (
            <Input
              {...props}
              name={name}
              defaultValue={value ?? ''}
              type={max ? 'text' : 'number'}
              maxLength={max}
              step={max ? undefined : 'any'}
              inputMode={max ? undefined : 'decimal'}
              disabled={save.isPending}
              onChange={() => clearFieldError(name)}
              onInvalid={
                max
                  ? undefined
                  : (event) => {
                      event.preventDefault();
                      setFieldErrors((errors) => ({
                        ...errors,
                        [name]: invalidResultMessages.INVALID_DECIMAL,
                      }));
                    }
              }
            />
          )}
        </FormField>
      ))}
      <div>
        <FormField label="Interpretation" error={fieldErrors.interpretation}>
          {(props) => (
            <Select
              {...props}
              name="interpretation"
              defaultValue={result?.interpretation ?? ''}
              disabled={save.isPending}
              onChange={() => clearFieldError('interpretation')}
            >
              <option value="">Select interpretation</option>
              {interpretations.map((option) => (
                <option key={option}>{option}</option>
              ))}
            </Select>
          )}
        </FormField>
        <div role="status">
          {warning && (
            <p className="mt-3 rounded-md bg-warning px-3.5 py-3 text-sm leading-5 text-warning-foreground">
              {warning}
            </p>
          )}
        </div>
      </div>
      <FormField label="Lab report (PDF, PNG or JPEG)" error={fieldErrors.fileId}>
        {(props) => (
          <Input
            {...props}
            type="file"
            name="report"
            accept="application/pdf,image/png,image/jpeg"
            disabled={save.isPending}
            onChange={() => {
              uploaded.current = undefined;
              clearFieldError('fileId');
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
        <FormField label="Correction reason" error={fieldErrors.reason}>
          {(props) => (
            <Input
              {...props}
              name="reason"
              required
              maxLength={1000}
              disabled={save.isPending}
              onChange={() => clearFieldError('reason')}
            />
          )}
        </FormField>
      )}
      {save.isError &&
        !Object.keys(resultFieldErrors(save.error)).length &&
        (save.error instanceof UploadError ? (
          <Notice alert>{save.error.message}</Notice>
        ) : (
          <LoadError error={save.error} />
        ))}
      <div className="flex flex-wrap gap-2">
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
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        <p className="min-w-0 font-medium wrap-anywhere">{resultValue(result)}</p>
        <ResultLabel value={result.interpretation} />
      </div>
      {(result.referenceLow !== null || result.referenceHigh !== null) && (
        <p className="text-muted-foreground">
          Reference range {result.referenceLow ?? '—'} to {result.referenceHigh ?? '—'}
        </p>
      )}
      <span className="text-muted-foreground">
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
    <div className="grid gap-3">
      {results.map((result) => (
        <div
          key={result.id}
          className="grid gap-2 not-first:border-t not-first:border-border not-first:pt-3"
        >
          <ResultDetails result={result} orgId={orgId} timezone={timezone} />
          {writable && result.status !== 'entered_in_error' && (
            <div className="flex flex-wrap gap-2">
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
        <Button
          type="button"
          tone="quiet"
          className="justify-self-start"
          onClick={() => setEditor('new')}
        >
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
