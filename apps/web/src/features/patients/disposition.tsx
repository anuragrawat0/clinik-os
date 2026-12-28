'use client';

import { deactivatePatientInput, markDuplicateInput, patientReasonCode } from '@clinik/shared';
import { useState } from 'react';
import { useHydrated } from '@/components/auth/use-hydrated';
import { Button } from '@/components/ui/button';
import { DialogClose } from '@/components/ui/dialog';
import { FormField } from '@/components/ui/form-field';
import { Select } from '@/components/ui/select';
import { Dialog, LoadError, Notice } from '@/features/m1/ui';
import { useSingleFlightSubmit } from '@/lib/use-single-flight-submit';
import { when } from '@/features/portal/common';
import { useCancellationPreview, usePatientAction, type Patient } from './patient-data';
import { PatientSearch, patientName } from './search';

const reasonLabels = {
  registered_in_error: 'Registered in error',
  patient_request: 'Patient request',
  duplicate_of_existing: 'Duplicate of an existing patient',
  other: 'Other',
};

function CancellationWarning({ preview }: { preview: ReturnType<typeof useCancellationPreview> }) {
  if (preview.isError) return <LoadError error={preview.error} />;
  if (preview.isPending) return <p role="status">Checking future visits…</p>;
  const visits = preview.data.cancellationVisits ?? [];
  return visits.length ? (
    <div className="grid gap-2">
      <strong>These future visits will be cancelled</strong>
      <ul>
        {visits.map((visit, index) => (
          <li key={index}>
            {when(visit.startsAt, visit.timezone)} · {visit.timezone} ·{' '}
            {visit.visitMode === 'video' ? 'Video' : 'In person'}
          </li>
        ))}
      </ul>
      <p>
        Rebook any needed visits on the surviving chart. Visits and records will stay on this chart.
      </p>
    </div>
  ) : (
    <p>No future visits to cancel.</p>
  );
}
export function MarkDuplicateForm({
  orgId,
  patientId,
  matches,
  disabled,
  onMark,
}: {
  orgId: string;
  patientId: string;
  matches: readonly {
    id: string;
    mrn: string;
    firstName: string;
    lastName: string;
    status: string;
  }[];
  disabled: boolean;
  onMark: (body: { existingPatientId: string }) => void;
}) {
  const hydrated = useHydrated();
  const [selected, setSelected] = useState('');
  const preview = useCancellationPreview(orgId, patientId, !!selected);
  const [confirm, setConfirm] = useState(false);
  const eligible = matches.filter(({ status }) => status === 'active');
  if (eligible.length === 0) return null;
  const existingPatientId = eligible.some(({ id }) => id === selected) ? selected : '';
  return (
    <form
      className="mt-3 flex flex-wrap items-end gap-2"
      method="post"
      onSubmit={(event) => {
        event.preventDefault();
        if (
          !hydrated ||
          disabled ||
          !existingPatientId ||
          !preview.data ||
          preview.isFetching ||
          preview.isError
        )
          return;
        if (preview.data.cancellationVisits?.length) {
          setConfirm(true);
          return;
        }
        const body = markDuplicateInput.safeParse({ existingPatientId });
        if (body.success) onMark(body.data);
      }}
    >
      <FormField label="Existing patient" className="min-w-40 flex-1">
        {(props) => (
          <Select
            {...props}
            required
            value={existingPatientId}
            disabled={disabled}
            onChange={(event) => setSelected(event.target.value)}
          >
            <option value="">Choose a match</option>
            {eligible.map((match) => (
              <option key={match.id} value={match.id}>
                {match.mrn} · {patientName(match)}
              </option>
            ))}
          </Select>
        )}
      </FormField>
      <Button
        type="submit"
        tone="quiet"
        disabled={
          !hydrated ||
          disabled ||
          !existingPatientId ||
          !preview.data ||
          preview.isFetching ||
          preview.isError
        }
      >
        Mark duplicate
      </Button>
      {selected && preview.isError && <LoadError error={preview.error} />}
      {confirm && (
        <Dialog title="Mark duplicate" busy={disabled} onClose={() => setConfirm(false)}>
          <CancellationWarning preview={preview} />
          <div className="flex flex-wrap justify-end gap-2">
            <DialogClose asChild>
              <Button type="button" tone="quiet" disabled={disabled}>
                Cancel
              </Button>
            </DialogClose>
            <Button
              type="button"
              disabled={disabled || !preview.data || preview.isFetching || preview.isError}
              onClick={() => {
                setConfirm(false);
                onMark({ existingPatientId });
              }}
            >
              Confirm cancellation and mark duplicate
            </Button>
          </div>
        </Dialog>
      )}
    </form>
  );
}

export function DeactivatePatientDialog({
  orgId,
  clinic,
  patientId,
  onClose,
}: {
  orgId: string;
  clinic: string;
  patientId: string;
  onClose: () => void;
}) {
  const hydrated = useHydrated();
  const runSubmit = useSingleFlightSubmit();
  const [reason, setReason] = useState('');
  const [existing, setExisting] = useState<Patient>();
  const action = usePatientAction(orgId, patientId);
  const duplicate = reason === 'duplicate_of_existing';
  const body = deactivatePatientInput.safeParse(
    duplicate ? { reasonCode: reason, existingPatientId: existing?.id } : { reasonCode: reason },
  );
  const preview = useCancellationPreview(orgId, patientId);
  const canSubmit =
    !!preview.data &&
    !preview.isFetching &&
    !preview.isError &&
    body.success &&
    existing?.id !== patientId;

  return (
    <Dialog title="Deactivate patient" onClose={onClose} busy={action.isPending} wide={duplicate}>
      <div className="grid gap-4">
        <FormField label="Reason">
          {(props) => (
            <Select
              {...props}
              value={reason}
              disabled={action.isPending}
              onChange={(event) => {
                setReason(event.target.value);
                setExisting(undefined);
                action.reset();
              }}
            >
              <option value="">Choose a reason</option>
              {patientReasonCode.options.map((code) => (
                <option key={code} value={code}>
                  {reasonLabels[code]}
                </option>
              ))}
            </Select>
          )}
        </FormField>
        {duplicate && (
          <div className="grid gap-4">
            {existing && (
              <Notice>
                You selected {patientName(existing)} ({existing.mrn}).
              </Notice>
            )}
            <PatientSearch
              orgId={orgId}
              clinic={clinic}
              disabled={action.isPending}
              picker={{ excludedId: patientId, selectedId: existing?.id, onSelect: setExisting }}
            />
          </div>
        )}
        <CancellationWarning preview={preview} />
        {action.isError && <LoadError error={action.error} />}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" tone="quiet" disabled={action.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            tone="destructive"
            disabled={!hydrated || action.isPending || !canSubmit}
            onClick={() => {
              if (!hydrated || action.isPending || !body.success || !canSubmit) return;
              void runSubmit(async () => {
                await action.mutateAsync({ kind: 'deactivate', body: body.data });
                onClose();
              });
            }}
          >
            Deactivate
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
