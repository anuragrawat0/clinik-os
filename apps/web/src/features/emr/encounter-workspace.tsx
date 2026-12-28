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
import { useFitsWindow } from '@/lib/use-fits-window';
import { useSingleFlightSubmit } from '@/lib/use-single-flight-submit';
import { cn } from '@/lib/utils';
import {
  clinicalParams,
  clinicalTime,
  emrKey,
  encounterPath,
  useVisit,
  type Visit,
} from './emr-data';
import { Diagnoses, Prescriptions } from './encounter-orders';
import { PatientIdentity } from './patient-identity';
import { NoteText, SoapEditor } from './soap-editor';
import { LabWorkspace } from './lab-workspace';
import { VisitSummary } from './visit-summary';

/** The time alone on the branch's current day, otherwise the date too. */
function startedLabel(startedAt: string, timezone: string) {
  const started = clinicalTime(startedAt, timezone);
  const split = started.lastIndexOf(', ');
  const today = clinicalTime(new Date().toISOString(), timezone);
  return today.startsWith(started.slice(0, split + 2)) ? started.slice(split + 2) : started;
}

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
        <details key={note.id} className="rounded-lg bg-panel px-4">
          <summary className="cursor-pointer py-3 font-semibold">
            Version {note.version}
            {note.signedAt && <> · {clinicalTime(note.signedAt, timezone)}</>}
          </summary>
          {note.amendmentReason && (
            <p className="mb-3 break-words">Amendment reason: {note.amendmentReason}</p>
          )}
          <div className="pb-4">
            <NoteText note={note} />
          </div>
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
  const [noteRef, noteFits] = useFitsWindow(16);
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

  const signedNote = visit.currentNote && (
    <section className="grid gap-4 rounded-lg bg-panel p-4" aria-label="Signed SOAP note">
      <h3>Signed note · Version {visit.currentNote.version}</h3>
      <NoteText note={visit.currentNote} />
    </section>
  );
  const editing = canAuthor && !!visit.draft;
  // One order for every width: phones stack it, wide screens move the second group to the right.
  const layout = cn(
    'grid grid-cols-[minmax(0,1fr)] gap-4',
    !compact && 'items-start xl:grid-cols-[minmax(0,3fr)_minmax(340px,2fr)]',
  );
  const column = 'grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4';

  return (
    <>
      {!compact && (
        <Heading
          title="Encounter workspace"
          detail={
            <PatientIdentity patient={visit}>
              , started {startedLabel(visit.startedAt, timezone)}
            </PatientIdentity>
          }
          actions={
            <Button asChild tone="quiet">
              <Link href={`${base}/patients/${visit.patientId}/chart`}>Patient chart</Link>
            </Button>
          }
        />
      )}
      <div className={layout}>
        <Card
          ref={noteRef}
          className={cn('grid gap-[18px]', !compact && noteFits && 'xl:sticky xl:top-4')}
          aria-label="SOAP note"
        >
          {!editing && <CardTitle>SOAP note</CardTitle>}
          {!editing && signedNote}
          {visit.draft &&
            (canAuthor ? (
              <SoapEditor
                title={<CardTitle>SOAP note</CardTitle>}
                signedNote={signedNote}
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
              <section aria-label="SOAP draft" className="grid gap-4 rounded-lg bg-panel p-4">
                <h3>Draft</h3>
                <NoteText note={visit.draft} />
              </section>
            ))}
          {!visit.draft && !visit.currentNote && (
            <p className="text-muted-foreground">No SOAP notes.</p>
          )}
          {visit.currentNote && (
            <div className="flex flex-wrap gap-2">
              {canAuthor && !visit.draft && (
                <Button type="button" tone="quiet" onClick={() => setAmending(true)}>
                  Amend note
                </Button>
              )}
              <Button
                type="button"
                tone="quiet"
                aria-expanded={history}
                onClick={() => setHistory(!history)}
              >
                Version history
              </Button>
            </div>
          )}
          {history && <NoteHistory orgId={orgId} id={visit.id} timezone={timezone} />}
        </Card>
        <div className={column}>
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
          {visit.status === 'closed' && (
            <p
              role="status"
              className="rounded-md bg-secondary px-3.5 py-3 text-secondary-foreground"
            >
              Visit completed
            </p>
          )}
          {canAuthor && open && (
            <Card className="grid gap-3" aria-label="Visit completion">
              <Button
                type="button"
                className="min-h-[50px] rounded-lg text-base"
                aria-describedby={!canComplete ? completeHint : undefined}
                disabled={!hydrated || !canComplete || complete.isPending}
                onClick={() => void run(() => complete.mutateAsync())}
              >
                Complete visit
              </Button>
              {!canComplete && (
                <p id={completeHint} className="text-muted-foreground">
                  Sign the SOAP note before completing the visit.
                </p>
              )}
              {complete.isError && <LoadError error={complete.error} />}
            </Card>
          )}
        </div>
      </div>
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
            <div className="flex flex-wrap gap-2">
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
    </>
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
