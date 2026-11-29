'use client';

import { deactivatePatientInput, markDuplicateInput, patientReasonCode } from '@clinik/shared';
import { useState } from 'react';
import { useHydrated } from '@/components/auth/use-hydrated';
import { Button } from '@/components/ui/button';
import { Dialog, LoadError, Notice } from '@/features/m1/ui';
import { useSingleFlightSubmit } from '@/lib/use-single-flight-submit';
import { usePatientAction, type Patient } from './patient-data';
import { PatientSearch, patientName } from './search';

const reasonLabels = {
  registered_in_error: 'Registered in error',
  patient_request: 'Patient request',
  duplicate_of_existing: 'Duplicate of an existing patient',
  other: 'Other',
};

export function MarkDuplicateForm({
  matches,
  disabled,
  onMark,
}: {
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
  const eligible = matches.filter(({ status }) => status === 'active');
  if (eligible.length === 0) return null;
  const existingPatientId = eligible.some(({ id }) => id === selected) ? selected : '';
  return (
    <form
      className="m1-inline-form registry-inline-form"
      method="post"
      onSubmit={(event) => {
        event.preventDefault();
        if (!hydrated || disabled || !existingPatientId) return;
        const body = markDuplicateInput.safeParse({ existingPatientId });
        if (body.success) onMark(body.data);
      }}
    >
      <label className="m1-field">
        Existing patient
        <select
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
        </select>
      </label>
      <Button type="submit" tone="quiet" disabled={!hydrated || disabled || !existingPatientId}>
        Mark duplicate
      </Button>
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
  const canSubmit = body.success && existing?.id !== patientId;

  return (
    <Dialog title="Deactivate patient" onClose={onClose} busy={action.isPending} wide={duplicate}>
      <div className="m1-form">
        <label className="m1-field">
          Reason
          <select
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
          </select>
        </label>
        {duplicate && (
          <div>
            {existing && (
              <Notice>
                Selected {existing.mrn} · {patientName(existing)}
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
        {action.isError && <LoadError error={action.error} />}
        <div className="m1-actions">
          <Button type="button" tone="quiet" disabled={action.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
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
