'use client';

import { diagnosisCorrectionReasons } from '@clinik/shared';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useHydrated } from '@/components/auth/use-hydrated';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { Select } from '@/components/ui/select';
import { LoadError } from '@/features/m1/ui';
import { apiClient } from '@/lib/api-client/client';
import { resourceData } from '@/lib/api-client/problems';
import type { components } from '@/lib/api-client/schema';
import { useSingleFlightSubmit } from '@/lib/use-single-flight-submit';
import { clinicalParams, encounterPath, type Diagnosis } from './emr-data';

type Reason = (typeof diagnosisCorrectionReasons)[number];
type DiagnosisUpdate = components['schemas']['DiagnosisUpdateDto'];
const reasonLabels: Record<Reason, string> = {
  incorrect_diagnosis: 'Incorrect diagnosis',
  wrong_patient: 'Wrong patient',
  duplicate: 'Duplicate entry',
  other: 'Other',
};

export function DiagnosisActions({
  orgId,
  encounterId,
  diagnosis,
  reload,
}: {
  orgId: string;
  encounterId: string;
  diagnosis: Diagnosis;
  reload: () => Promise<unknown>;
}) {
  const hydrated = useHydrated();
  const submit = useSingleFlightSubmit();
  const [editing, setEditing] = useState(false);
  const [reason, setReason] = useState('');
  const update = useMutation({
    gcTime: 0,
    mutationFn: async (body: DiagnosisUpdate) =>
      resourceData(
        await apiClient.PATCH(`${encounterPath}/diagnoses/{diagnosisId}`, {
          params: {
            path: { ...clinicalParams(orgId, encounterId).path, diagnosisId: diagnosis.id },
          },
          body,
        }),
      ),
    onSuccess: async () => {
      setEditing(false);
      setReason('');
      await reload();
    },
  });
  if (diagnosis.verificationStatus === 'entered_in_error') return null;
  const disabled = !hydrated || update.isPending;
  return (
    <div className="grid gap-2">
      {editing ? (
        <form
          method="post"
          autoComplete="off"
          className="grid gap-3 rounded-lg bg-panel p-4"
          onSubmit={(event) => {
            event.preventDefault();
            const reasonCode = diagnosisCorrectionReasons.find((candidate) => candidate === reason);
            if (!disabled && reasonCode) {
              void submit(() =>
                update.mutateAsync({ verificationStatus: 'entered_in_error', reasonCode }),
              );
            }
          }}
        >
          <FormField label="Correction reason">
            {(props) => (
              <Select
                {...props}
                required
                value={reason}
                disabled={disabled}
                onChange={(event) => setReason(event.target.value)}
              >
                <option value="">Choose a reason</option>
                {diagnosisCorrectionReasons.map((code) => (
                  <option key={code} value={code}>
                    {reasonLabels[code]}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={disabled || !reason}>
              Confirm correction
            </Button>
            <Button
              type="button"
              tone="quiet"
              disabled={update.isPending}
              onClick={() => {
                setEditing(false);
                setReason('');
                update.reset();
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          {diagnosis.clinicalStatus !== 'resolved' && (
            <Button
              type="button"
              tone="quiet"
              disabled={disabled}
              onClick={() => void submit(() => update.mutateAsync({ clinicalStatus: 'resolved' }))}
            >
              Resolve diagnosis
            </Button>
          )}
          <Button
            type="button"
            tone="quiet"
            disabled={disabled}
            onClick={() => {
              update.reset();
              setEditing(true);
            }}
          >
            Mark entered in error
          </Button>
        </div>
      )}
      {update.isError && <LoadError error={update.error} />}
    </div>
  );
}
