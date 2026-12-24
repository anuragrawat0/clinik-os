'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useHydrated } from '@/components/auth/use-hydrated';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { FormField } from '@/components/ui/form-field';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { LoadError, ReadError } from '@/features/m1/ui';
import { apiClient } from '@/lib/api-client/client';
import { resourceData } from '@/lib/api-client/problems';
import type { components } from '@/lib/api-client/schema';
import { useSingleFlightSubmit } from '@/lib/use-single-flight-submit';
import { clinicalParams, clinicalTime, emrKey, encounterPath } from './emr-data';

type Summary = components['schemas']['SummaryDto'];
type Props = { orgId: string; id: string; closed: boolean; timezone: string };
const summaryPath = `${encounterPath}/patient-summary` as const;
const key = (orgId: string, id: string) => [...emrKey(orgId), id, 'visit-summary'];

function Editor({ summary, orgId, id, closed, timezone }: Props & { summary: Summary }) {
  const [text, setText] = useState(summary.text ?? '');
  const [confirm, setConfirm] = useState(false);
  const cache = useQueryClient();
  const hydrated = useHydrated();
  const run = useSingleFlightSubmit();
  const params = clinicalParams(orgId, id);
  const save = useMutation({
    gcTime: 0,
    mutationFn: async () =>
      resourceData(await apiClient.PATCH(summaryPath, { params, body: { text } })),
    onSuccess: (value) => {
      cache.setQueryData(key(orgId, id), value);
      setText(value.text ?? '');
    },
  });
  const release = useMutation({
    gcTime: 0,
    mutationFn: async () =>
      resourceData(await apiClient.POST(`${summaryPath}/release`, { params })),
    onSuccess: (value) => {
      cache.setQueryData(key(orgId, id), value);
      setConfirm(false);
    },
  });
  if (!summary.canEdit)
    return (
      <>
        {summary.releasedAt && (
          <p className="text-muted-foreground">
            Released · {clinicalTime(summary.releasedAt, timezone)}
          </p>
        )}
        <p className="whitespace-pre-wrap break-words">{summary.text || 'No summary recorded.'}</p>
      </>
    );
  return (
    <>
      <form
        method="post"
        autoComplete="off"
        className="grid gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (hydrated) void run(() => save.mutateAsync());
        }}
      >
        <FormField label="Summary for the patient">
          {(props) => (
            <Textarea
              {...props}
              rows={5}
              value={text}
              maxLength={4000}
              disabled={save.isPending || release.isPending}
              onChange={({ target }) => {
                setText(target.value);
                if (save.isSuccess) save.reset();
              }}
            />
          )}
        </FormField>
        {save.isError && <LoadError error={save.error} />}
        {save.isSuccess && (
          <p role="status" className="text-muted-foreground">
            Summary saved
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            type="submit"
            disabled={!hydrated || save.isPending || text === (summary.text ?? '')}
          >
            Save summary
          </Button>
          {closed && (
            <Button
              type="button"
              tone="quiet"
              disabled={!hydrated || save.isPending || !text.trim() || text !== summary.text}
              onClick={() => setConfirm(true)}
            >
              Release summary
            </Button>
          )}
        </div>
      </form>
      <Dialog
        open={confirm}
        onOpenChange={(open) => {
          if (!release.isPending) {
            setConfirm(open);
            if (!open) release.reset();
          }
        }}
      >
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>Release visit summary?</DialogTitle>
          <p>The summary will be read-only after release.</p>
          {release.isError && <LoadError error={release.error} />}
          <div className="flex gap-2">
            <Button
              type="button"
              disabled={release.isPending}
              onClick={() => void run(() => release.mutateAsync())}
            >
              Confirm release
            </Button>
            <Button
              type="button"
              tone="quiet"
              disabled={release.isPending}
              onClick={() => setConfirm(false)}
            >
              Cancel
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function VisitSummary(props: Props) {
  const { orgId, id } = props;
  const summary = useQuery({
    queryKey: key(orgId, id),
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) =>
      resourceData(await apiClient.GET(summaryPath, { params: clinicalParams(orgId, id), signal })),
  });
  return (
    <Card className="grid gap-3" aria-label="Visit summary">
      <CardTitle>Visit summary</CardTitle>
      {summary.isPending && <LoadingSkeleton label="Loading visit summary" />}
      {summary.isError && <ReadError error={summary.error} />}
      {summary.data && <Editor {...props} summary={summary.data} />}
    </Card>
  );
}
