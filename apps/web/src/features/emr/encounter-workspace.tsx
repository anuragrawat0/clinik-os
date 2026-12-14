'use client';

import Link from 'next/link';
import { isCancelledError, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useHydrated } from '@/components/auth/use-hydrated';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { useRefreshAppointments } from '@/features/appointments/appointment-data';
import { hasPermission } from '@/features/m1/permissions';
import { clinicPath, useClinic } from '@/features/m1/shell';
import { Heading, LoadError, ReadError, Unavailable, textField } from '@/features/m1/ui';
import { apiClient } from '@/lib/api-client/client';
import { resourceData } from '@/lib/api-client/problems';
import { useSingleFlightSubmit } from '@/lib/use-single-flight-submit';
import {
  clinicalParams,
  clinicalTime,
  emrKey,
  encounterPath,
  useVisit,
  type Visit,
} from './emr-data';
import { Diagnoses, Prescriptions } from './encounter-orders';
import { NoteText, SoapEditor } from './soap-editor';
import { LabWorkspace } from './lab-workspace';
import { VisitSummary } from './visit-summary';

function NoteHistory({ orgId, id, timezone }: { orgId: string; id: string; timezone: string }) {
  const history = useQuery({
    queryKey: [...emrKey(orgId), id, 'soap-history'],
    gcTime: 0,
    queryFn: async ({ signal }) =>
      resourceData(
        await apiClient.GET(`${encounterPath}/soap-notes`, {
          params: clinicalParams(orgId, id),
          signal,
        }),
      ),
  });
  return (
    <div className="grid gap-2">
      {history.isPending && <LoadingSkeleton label="Loading SOAP history" />}
      {history.isError && <ReadError error={history.error} />}
      {history.data?.map((note) => (
        <details key={note.id} className="rounded-md border border-border p-3">
          <summary className="cursor-pointer font-semibold">
            Version {note.version}
            {note.signedAt && <> · {clinicalTime(note.signedAt, timezone)}</>}
          </summary>
          {note.amendmentReason && (
            <p className="my-2 break-words">Amendment reason: {note.amendmentReason}</p>
          )}
          <NoteText note={note} />
        </details>
      ))}
    </div>
  );
}

function Workspace({
  visit,
  orgId,
  update,
  reload,
  compact,
  onCompleted,
}: {
  visit: Visit;
  orgId: string;
  update: (next: Visit) => void;
  reload: () => Promise<void>;
  compact: boolean;
  onCompleted?: () => Promise<unknown>;
}) {
  const [amending, setAmending] = useState(false);
  const [history, setHistory] = useState(false);
  const [editorKey, setEditorKey] = useState(0);
  const cache = useQueryClient();
  const run = useSingleFlightSubmit();
  const hydrated = useHydrated();
  const completeHint = useId();
  const { membership } = useClinic();
  const base = clinicPath(membership.organizationSlug);
  const params = clinicalParams(orgId, visit.id);
  const refreshAppointments = useRefreshAppointments(orgId);
  const timezone = visit.timezone ?? 'UTC';
  const canAuthor = visit.canAuthor && visit.status !== 'entered_in_error';
  const canComplete = visit.currentNote !== null && visit.draft === null;
  const open = visit.status === 'open';

  const amend = useMutation({
    gcTime: 0,
    mutationFn: async (reason: string) =>
      resourceData(
        await apiClient.POST(`${encounterPath}/soap-note/amend`, {
          params,
          body: { reason },
        }),
      ),
    onSuccess: (draft) => {
      update({ ...visit, draft });
      setAmending(false);
    },
  });
  const complete = useMutation({
    gcTime: 0,
    mutationFn: async () =>
      resourceData(await apiClient.POST(`${encounterPath}/close`, { params })),
    onSuccess: async () => {
      update({ ...visit, status: 'closed' });
      await refreshAppointments();
      await reload();
      await onCompleted?.();
    },
  });

  return (
    <div className="grid gap-4">
      {!compact && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <Heading title="Encounter workspace" />
            <p>
              {visit.mrn} · {clinicalTime(visit.startedAt, timezone)}
            </p>
          </div>
          <Link
            className="text-sm font-semibold text-primary underline underline-offset-4"
            href={`${base}/patients/${visit.patientId}/chart`}
          >
            Patient chart
          </Link>
        </div>
      )}
      <Card className="grid gap-3" aria-label="SOAP note">
        <CardTitle>SOAP note</CardTitle>
        {visit.currentNote && (
          <section className="grid gap-3" aria-label="Signed SOAP note">
            <h3 className="font-semibold">Signed note · Version {visit.currentNote.version}</h3>
            <NoteText note={visit.currentNote} />
          </section>
        )}
        {visit.draft &&
          (canAuthor ? (
            <SoapEditor
              key={`${visit.draft.id}-${editorKey}`}
              draft={visit.draft}
              orgId={orgId}
              id={visit.id}
              onReload={async () => {
                await reload();
                setEditorKey((key) => key + 1);
              }}
              onSigned={(currentNote) => {
                update({ ...visit, draft: null, currentNote });
                void cache.invalidateQueries({
                  queryKey: [...emrKey(orgId), visit.id, 'soap-history'],
                });
              }}
            />
          ) : (
            <section aria-label="SOAP draft">
              <h3 className="font-semibold">Draft</h3>
              <NoteText note={visit.draft} />
            </section>
          ))}
        {!visit.draft && !visit.currentNote && <p>No SOAP notes.</p>}
        <div className="flex flex-wrap gap-2">
          {canAuthor && visit.currentNote && !visit.draft && (
            <Button type="button" tone="quiet" onClick={() => setAmending(true)}>
              Amend note
            </Button>
          )}
          {visit.currentNote && (
            <Button
              type="button"
              tone="quiet"
              aria-expanded={history}
              onClick={() => setHistory(!history)}
            >
              Version history
            </Button>
          )}
        </div>
        {history && <NoteHistory orgId={orgId} id={visit.id} timezone={timezone} />}
      </Card>
      {!compact && <Diagnoses orgId={orgId} id={visit.id} canAuthor={canAuthor} open={open} />}
      <Prescriptions orgId={orgId} id={visit.id} canAuthor={canAuthor} open={open} />
      {!compact && (
        <LabWorkspace
          orgId={orgId}
          id={visit.id}
          open={open}
          writable={canAuthor}
          timezone={timezone}
        />
      )}
      {!compact && (
        <VisitSummary
          orgId={orgId}
          id={visit.id}
          closed={visit.status === 'closed'}
          timezone={timezone}
        />
      )}
      {visit.status === 'closed' && <p role="status">Visit completed</p>}
      {canAuthor && open && (
        <section className="grid justify-items-start gap-2" aria-label="Visit completion">
          <Button
            type="button"
            aria-describedby={!canComplete ? completeHint : undefined}
            disabled={!hydrated || !canComplete || complete.isPending}
            onClick={() => void run(() => complete.mutateAsync())}
          >
            Complete visit
          </Button>
          {!canComplete && (
            <p id={completeHint} className="text-sm text-muted-foreground">
              Sign the SOAP note before completing the visit.
            </p>
          )}
          {complete.isError && <LoadError error={complete.error} />}
        </section>
      )}
      <Dialog
        open={amending}
        onOpenChange={(next) => {
          if (!amend.isPending) {
            setAmending(next);
            if (!next) amend.reset();
          }
        }}
      >
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>Amend SOAP note</DialogTitle>
          <form
            method="post"
            autoComplete="off"
            className="grid gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              const reason = textField(new FormData(event.currentTarget), 'reason');
              if (hydrated && reason) void run(() => amend.mutateAsync(reason));
            }}
          >
            <FormField label="Amendment reason">
              {(props) => (
                <Input
                  {...props}
                  name="reason"
                  required
                  maxLength={1000}
                  disabled={amend.isPending}
                />
              )}
            </FormField>
            {amend.isError && <LoadError error={amend.error} />}
            <div className="flex gap-2">
              <Button type="submit" disabled={!hydrated || amend.isPending}>
                Create amendment draft
              </Button>
              <Button
                type="button"
                tone="quiet"
                disabled={amend.isPending}
                onClick={() => setAmending(false)}
              >
                Cancel
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function VisitPage({
  id,
  fromAppointment,
  compact,
  onCompleted,
}: {
  id: string;
  fromAppointment: boolean;
  compact: boolean;
  onCompleted?: () => Promise<unknown>;
}) {
  const orgId = useClinic().membership.organizationId;
  const cache = useQueryClient();
  const visit = useVisit(orgId, id, fromAppointment);
  if (visit.isPending) return <LoadingSkeleton label="Loading encounter" />;
  if (visit.isError) return <ReadError error={visit.error} />;
  return (
    <Workspace
      key={visit.data.id}
      visit={visit.data}
      orgId={orgId}
      compact={compact}
      onCompleted={onCompleted}
      update={(next) =>
        cache.setQueryData([...emrKey(orgId), fromAppointment ? 'appointment' : 'visit', id], next)
      }
      reload={async () => {
        try {
          await visit.refetch({ throwOnError: true });
        } catch (error) {
          if (!isCancelledError(error)) throw error;
        }
      }}
    />
  );
}

export function EncounterWorkspace({
  id,
  fromAppointment = false,
  compact = false,
  onCompleted,
}: {
  id: string;
  fromAppointment?: boolean;
  compact?: boolean;
  onCompleted?: () => Promise<unknown>;
}) {
  const { roles, user } = useClinic();
  return user.isPlatformAdmin || !hasPermission(roles, 'clinical.read') ? (
    <Unavailable />
  ) : (
    <VisitPage
      id={id}
      fromAppointment={fromAppointment}
      compact={compact}
      onCompleted={onCompleted}
    />
  );
}
