'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { Textarea } from '@/components/ui/textarea';
import { LoadError } from '@/features/m1/ui';
import { apiClient } from '@/lib/api-client/client';
import { isProblem, resourceData } from '@/lib/api-client/problems';
import { clinicalParams, encounterPath, type Note, type SoapFields } from './emr-data';

const fields = {
  subjective: 'Subjective',
  objective: 'Objective',
  assessment: 'Assessment',
  plan: 'Plan',
} as const;
type Field = keyof typeof fields;

export function NoteText({ note }: { note: Note }) {
  return (
    <dl className="grid gap-3.5">
      {(Object.keys(fields) as Field[]).map((key) => (
        <div key={key}>
          <dt className="text-muted-foreground">{fields[key]}</dt>
          <dd className="whitespace-pre-wrap break-words">{note[key] || '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

export function SoapEditor({
  orgId,
  id,
  draft,
  title,
  signedNote,
  onSigned,
  onReload,
}: {
  orgId: string;
  id: string;
  draft: Note;
  title: ReactNode;
  signedNote: ReactNode;
  onSigned: (note: Note) => void;
  onReload: () => Promise<void>;
}) {
  const { subjective, objective, assessment, plan } = draft;
  const [fieldsValue, setFields] = useState<SoapFields>({
    subjective,
    objective,
    assessment,
    plan,
  });
  const saved = useRef(fieldsValue);
  const pending = useRef(fieldsValue);
  const match = useRef(draft.etag);
  const inFlight = useRef<Promise<void> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [status, setStatus] = useState<'idle' | 'pending' | 'saving' | 'saved'>('idle');
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const action = useRef(false);
  const conflict = isProblem(error, 'VERSION_CONFLICT') || isProblem(error, 'NOTE_NOT_DRAFT');

  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (pending.current === saved.current) return;
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      clearTimeout(timer.current);
      window.removeEventListener('beforeunload', beforeUnload);
    };
  }, []);

  const requestParams = () => ({
    ...clinicalParams(orgId, id),
    header: { 'If-Match': match.current },
  });

  function flush(): Promise<void> {
    if (inFlight.current) return inFlight.current;
    if (pending.current === saved.current) return Promise.resolve();
    setError(undefined);
    setStatus('saving');
    const save = async () => {
      while (pending.current !== saved.current) {
        const body = pending.current;
        const result = resourceData(
          await apiClient.PATCH(`${encounterPath}/soap-note`, {
            params: requestParams(),
            body,
          }),
        );
        match.current = result.etag;
        saved.current = body;
      }
      setStatus('saved');
    };
    inFlight.current = save()
      .catch((failure: unknown) => {
        setError(failure);
        setStatus('pending');
        throw failure;
      })
      .finally(() => {
        inFlight.current = null;
      });
    return inFlight.current;
  }

  function edit(key: Field, value: string) {
    const next = { ...pending.current, [key]: value };
    pending.current = next;
    setFields(next);
    setStatus('pending');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      void flush().catch(() => undefined);
    }, 450);
  }

  async function perform(task: () => Promise<void>) {
    if (action.current) return;
    action.current = true;
    setBusy(true);
    clearTimeout(timer.current);
    try {
      await task();
    } catch (failure) {
      setError(failure);
    } finally {
      action.current = false;
      setBusy(false);
    }
  }

  function sign() {
    return perform(async () => {
      await flush();
      setError(undefined);
      onSigned(
        resourceData(
          await apiClient.POST(`${encounterPath}/soap-note/sign`, { params: requestParams() }),
        ),
      );
    });
  }

  return (
    <div className="grid gap-[18px]">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        {title}
        <Badge
          role="status"
          tone={
            error
              ? 'negative'
              : status === 'saved'
                ? 'positive'
                : status === 'saving'
                  ? 'neutral'
                  : 'warning'
          }
        >
          {error
            ? 'Draft changes need attention.'
            : {
                idle: 'Draft',
                pending: 'Unsaved changes',
                saving: 'Saving draft…',
                saved: 'Draft saved',
              }[status]}
        </Badge>
      </div>
      {signedNote}
      <fieldset className="grid gap-[18px]" disabled={busy || conflict}>
        {(Object.keys(fields) as Field[]).map((key) => (
          <FormField key={key} label={fields[key]}>
            {(props) => (
              <Textarea
                {...props}
                autoComplete="off"
                rows={key === 'subjective' || key === 'plan' ? 4 : 3}
                value={fieldsValue[key] ?? ''}
                maxLength={20_000}
                onChange={(event) => edit(key, event.target.value)}
              />
            )}
          </FormField>
        ))}
      </fieldset>
      {error != null && <LoadError error={error} />}
      <div className="flex flex-wrap items-center gap-x-[18px] gap-y-3">
        <Button type="button" disabled={busy || conflict} onClick={() => void sign()}>
          Sign SOAP note
        </Button>
        {!conflict && (
          <p className="text-muted-foreground">
            You can’t edit a note after signing. You can amend it.
          </p>
        )}
        {conflict && (
          <Button type="button" tone="quiet" disabled={busy} onClick={() => void perform(onReload)}>
            Discard local changes and reload
          </Button>
        )}
        {error != null && !conflict && status === 'pending' && (
          <Button type="button" tone="quiet" disabled={busy} onClick={() => void perform(flush)}>
            Retry saving
          </Button>
        )}
      </div>
    </div>
  );
}
