'use client';

import {
  commonIcd10Diagnoses,
  isPrescriptionQuantity,
  prescriptionNumberLimits,
} from '@clinik/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useHydrated } from '@/components/auth/use-hydrated';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { LoadError, ReadError, textField } from '@/features/m1/ui';
import { apiClient } from '@/lib/api-client/client';
import {
  problemFieldErrors,
  resourceData,
  unconfirmedPrescriptionSave,
} from '@/lib/api-client/problems';
import { useSingleFlightSubmit } from '@/lib/use-single-flight-submit';
import { DiagnosisActions } from './diagnosis-actions';
import {
  clinicalParams,
  emrKey,
  encounterPath,
  type Prescription,
  type PrescriptionInput,
} from './emr-data';

export function Diagnoses({
  orgId,
  id,
  canAuthor,
  open,
}: {
  orgId: string;
  id: string;
  canAuthor: boolean;
  open: boolean;
}) {
  const params = clinicalParams(orgId, id);
  const hydrated = useHydrated();
  const run = useSingleFlightSubmit();
  const [code, setCode] = useState('');
  const query = useQuery({
    queryKey: [...emrKey(orgId), id, 'diagnoses'],
    gcTime: 0,
    queryFn: async ({ signal }) =>
      resourceData(await apiClient.GET(`${encounterPath}/diagnoses`, { params, signal })),
  });
  const save = useMutation({
    gcTime: 0,
    mutationFn: async (entry: (typeof commonIcd10Diagnoses)[number]) =>
      resourceData(
        await apiClient.POST(`${encounterPath}/diagnoses`, {
          params,
          body: { codeSystem: 'icd10', code: entry[0], display: entry[1] },
        }),
      ),
    onSuccess: () => {
      setCode('');
      void query.refetch();
    },
  });
  return (
    <Card className="grid gap-3">
      <CardTitle>Diagnoses</CardTitle>
      {query.isPending && <LoadingSkeleton label="Loading diagnoses" />}
      {query.isError && <ReadError error={query.error} />}
      {query.data?.length === 0 && <p className="text-muted-foreground">No diagnoses recorded.</p>}
      {!!query.data?.length && (
        <ul className="grid divide-y divide-border">
          {query.data.map((item) => (
            <li key={item.id} className="grid gap-2.5 py-3 first:pt-0 last:pb-0">
              <span className="font-medium wrap-anywhere">
                {item.display} ({item.code})
                {item.verificationStatus === 'entered_in_error'
                  ? ' · Entered in error'
                  : item.clinicalStatus === 'resolved' && ' · Resolved'}
              </span>
              {canAuthor && (
                <DiagnosisActions
                  orgId={orgId}
                  encounterId={id}
                  diagnosis={item}
                  reload={query.refetch}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      {canAuthor && open && (
        <form
          method="post"
          autoComplete="off"
          className="flex flex-wrap items-end gap-2.5 border-t border-border pt-4"
          onSubmit={(event) => {
            event.preventDefault();
            const entry = commonIcd10Diagnoses.find(([candidate]) => candidate === code);
            if (hydrated && entry) void run(() => save.mutateAsync(entry));
          }}
        >
          <FormField label="ICD-10 diagnosis" className="flex-[1_1_180px] max-sm:basis-full">
            {(props) => (
              <Select
                {...props}
                value={code}
                onChange={(event) => setCode(event.target.value)}
                required
              >
                <option value="">Choose a diagnosis</option>
                {commonIcd10Diagnoses.map(([value, display]) => (
                  <option key={value} value={value}>
                    {value} · {display}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
          <Button tone="quiet" type="submit" disabled={!hydrated || !code || save.isPending}>
            Add diagnosis
          </Button>
        </form>
      )}
      {save.isError && <LoadError error={save.error} />}
    </Card>
  );
}

type Item = Prescription['items'][number];
const itemFields = [
  ['medicationDisplay', 'Medication', 300],
  ['dose', 'Dose', 100],
  ['route', 'Route', 50],
  ['frequency', 'Frequency', 100],
  ['instructions', 'Instructions', 1000],
] as const;
const numberFields = [
  ['durationDays', 'Duration in days', 'Enter a whole number from 1 to 32,767.'],
  [
    'quantity',
    'Quantity',
    'Enter a quantity from 0.01 to 99,999,999.99 with up to two decimal places.',
  ],
  ['refills', 'Refills', 'Enter a whole number from 0 to 12.'],
] as const;
const invalidField = 'Check this field and try again.';
type FieldErrors = Partial<Record<string, string>>;

function PrescriptionForm({
  initial,
  onSave,
  onCancel,
  busy,
  error,
}: {
  initial?: Prescription;
  onSave: (body: PrescriptionInput, onError: (error: unknown) => void) => void;
  onCancel: () => void;
  busy: boolean;
  error?: unknown;
}) {
  const hydrated = useHydrated();
  const [rows, setRows] = useState<{ key: number; item?: Item }[]>(
    () => initial?.items.map((item, key) => ({ key, item })) ?? [{ key: 0 }],
  );
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const next = useRef(rows.length);

  function fieldError(name: string, message?: string) {
    setFieldErrors((errors) => ({ ...errors, [name]: message }));
  }

  function showServerErrors(failure: unknown) {
    const codes = problemFieldErrors(failure);
    const errors: FieldErrors = {};
    if (codes.notes === 'INVALID_PRESCRIPTION_FIELD') errors.notes = invalidField;
    rows.forEach(({ key }, index) => {
      for (const [name, , message] of numberFields) {
        if (Object.hasOwn(codes, `items.${index}.${name}`)) errors[`${name}-${key}`] = message;
      }
      for (const [name] of itemFields) {
        if (codes[`items.${index}.${name}`] === 'INVALID_PRESCRIPTION_FIELD') {
          errors[`${name}-${key}`] = invalidField;
        }
      }
    });
    setFieldErrors(errors);
  }

  return (
    <form
      method="post"
      autoComplete="off"
      aria-label="Prescription draft"
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!hydrated || busy) return;
        const data = new FormData(event.currentTarget);
        const errors: FieldErrors = {};
        const items = rows.map(({ key, item }) => {
          const durationDays = textField(data, `durationDays-${key}`);
          const quantity = textField(data, `quantity-${key}`);
          if (quantity && !isPrescriptionQuantity(quantity))
            errors[`quantity-${key}`] = numberFields[1][2];
          return {
            medicationDisplay: textField(data, `medicationDisplay-${key}`),
            medicationCode: item?.medicationCode,
            medicationCodeSystem: item?.medicationCodeSystem,
            dose: textField(data, `dose-${key}`) || null,
            route: textField(data, `route-${key}`) || null,
            frequency: textField(data, `frequency-${key}`) || null,
            instructions: textField(data, `instructions-${key}`) || null,
            quantity: quantity || null,
            durationDays: durationDays ? Number(durationDays) : null,
            refills: Number(textField(data, `refills-${key}`) || '0'),
          };
        });
        setFieldErrors(errors);
        if (Object.keys(errors).length) return;
        onSave({ notes: textField(data, 'notes') || null, items }, showServerErrors);
      }}
    >
      {rows.map(({ key, item }, index) => (
        <fieldset
          className="grid gap-3 rounded-lg bg-panel p-4 pt-3 sm:grid-cols-2"
          key={key}
          disabled={busy}
        >
          <legend className="float-left font-semibold sm:col-span-full">
            Medication {index + 1}
          </legend>
          {itemFields.map(([name, label, limit]) => (
            <FormField key={name} label={label} error={fieldErrors[`${name}-${key}`]}>
              {(props) => (
                <Input
                  {...props}
                  name={`${name}-${key}`}
                  defaultValue={item?.[name] ?? ''}
                  maxLength={limit}
                  required={name === 'medicationDisplay'}
                  onChange={() => fieldError(`${name}-${key}`)}
                />
              )}
            </FormField>
          ))}
          {numberFields.map(([name, label, message]) => {
            const field = `${name}-${key}`;
            return (
              <FormField key={name} label={label} error={fieldErrors[field]}>
                {(props) => (
                  <Input
                    {...props}
                    {...prescriptionNumberLimits[name]}
                    type="number"
                    name={field}
                    defaultValue={item?.[name] ?? (name === 'refills' ? 0 : '')}
                    onChange={({ currentTarget: { validity, value } }) =>
                      fieldError(
                        field,
                        !validity.valid ||
                          (name === 'quantity' && value && !isPrescriptionQuantity(value))
                          ? message
                          : undefined,
                      )
                    }
                    onInvalid={(event) => {
                      event.preventDefault();
                      fieldError(field, message);
                    }}
                  />
                )}
              </FormField>
            );
          })}
          {rows.length > 1 && (
            <Button
              type="button"
              tone="quiet"
              onClick={() => setRows(rows.filter((row) => row.key !== key))}
            >
              Remove medication {index + 1}
            </Button>
          )}
        </fieldset>
      ))}
      <FormField label="Prescription notes" error={fieldErrors.notes}>
        {(props) => (
          <Input
            {...props}
            name="notes"
            maxLength={2000}
            defaultValue={initial?.notes ?? ''}
            disabled={busy}
            onChange={() => fieldError('notes')}
          />
        )}
      </FormField>
      {error != null && <LoadError error={error} />}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          tone="quiet"
          disabled={busy || rows.length >= 50}
          onClick={() => {
            const key = next.current++;
            setRows([...rows, { key }]);
          }}
        >
          Add medication
        </Button>
        <Button type="submit" disabled={!hydrated || busy}>
          Save prescription draft
        </Button>
        <Button type="button" tone="quiet" disabled={busy} onClick={onCancel}>
          Discard form
        </Button>
      </div>
    </form>
  );
}

export function MedicationList({ items }: { items: Item[] }) {
  return (
    <ul className="grid gap-3">
      {items.map((item) => (
        <li key={item.id} className="wrap-anywhere">
          <strong className="block">{item.medicationDisplay}</strong>
          {[
            item.dose,
            item.route,
            item.frequency,
            item.durationDays && `${item.durationDays} days`,
            item.quantity && `Quantity ${item.quantity}`,
            item.refills > 0 && `Refills ${item.refills}`,
          ]
            .filter(Boolean)
            .map((value, index) => (
              <span key={index}>
                <span className={index ? undefined : 'sr-only'}> · </span>
                {value}
              </span>
            ))}
          {item.instructions && <p className="text-muted-foreground">{item.instructions}</p>}
        </li>
      ))}
    </ul>
  );
}

const prescriptionTone: Record<Prescription['status'], 'warning' | 'positive' | 'neutral'> = {
  draft: 'warning',
  active: 'positive',
  completed: 'neutral',
  cancelled: 'neutral',
  entered_in_error: 'neutral',
};
type RxTransition = 'sign' | 'cancel' | 'complete';
type RxAction = { id: string; action: RxTransition } | { id?: string; body: PrescriptionInput };

export function Prescriptions({
  orgId,
  id,
  canAuthor,
  open,
}: {
  orgId: string;
  id: string;
  canAuthor: boolean;
  open: boolean;
}) {
  const params = clinicalParams(orgId, id);
  const hydrated = useHydrated();
  const run = useSingleFlightSubmit();
  const cache = useQueryClient();
  const queryKey = [...emrKey(orgId), id, 'prescriptions'];
  const [editing, setEditing] = useState<Prescription | 'new'>();
  const query = useQuery({
    queryKey,
    gcTime: 0,
    queryFn: async ({ signal }) =>
      resourceData(await apiClient.GET(`${encounterPath}/prescriptions`, { params, signal })),
  });
  const change = useMutation({
    gcTime: 0,
    mutationFn: async (input: RxAction) => {
      if ('action' in input) {
        resourceData(
          await apiClient.POST(`${encounterPath}/prescriptions/{prescriptionId}/{action}`, {
            params: { path: { ...params.path, prescriptionId: input.id, action: input.action } },
          }),
        );
        return null;
      }
      const response = input.id
        ? await apiClient.PATCH(`${encounterPath}/prescriptions/{prescriptionId}`, {
            params: { path: { ...params.path, prescriptionId: input.id } },
            body: input.body,
          })
        : await apiClient.POST(`${encounterPath}/prescriptions`, { params, body: input.body });
      const draft = resourceData(response);
      if (
        response.response.status !== (input.id ? 200 : 201) ||
        typeof draft?.id !== 'string' ||
        !draft.id ||
        (input.id && draft.id !== input.id) ||
        draft.status !== 'draft' ||
        draft.signedAt !== null ||
        !Array.isArray(draft.items) ||
        draft.items.length !== input.body.items.length ||
        draft.items.some(
          (item) =>
            typeof item?.id !== 'string' || !item.id || typeof item.medicationDisplay !== 'string',
        )
      ) {
        throw unconfirmedPrescriptionSave();
      }
      return draft;
    },
    onSuccess: async (draft) => {
      if (!draft) {
        await query.refetch();
        return;
      }
      await cache.cancelQueries({ queryKey, exact: true });
      cache.setQueryData<Prescription[]>(queryKey, (previous = []) =>
        previous.some(({ id }) => id === draft.id)
          ? previous.map((item) => (item.id === draft.id ? draft : item))
          : [draft, ...previous],
      );
      setEditing(undefined);
    },
  });
  const transition = (rxId: string, action: RxTransition) =>
    void run(() => change.mutateAsync({ id: rxId, action }));

  return (
    <Card className="grid gap-3">
      <CardTitle>Prescriptions</CardTitle>
      {query.isPending && <LoadingSkeleton label="Loading prescriptions" />}
      {query.isError && <ReadError error={query.error} />}
      {query.data?.length === 0 && (
        <p className="text-muted-foreground">No prescriptions recorded.</p>
      )}
      {query.data?.map((rx) => (
        <section
          key={rx.id}
          className="grid gap-3 rounded-lg bg-panel p-4"
          aria-label={`Prescription ${rx.status}`}
        >
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3">
            <h3 className="col-start-2">
              <Badge className="capitalize" tone={prescriptionTone[rx.status]}>
                {rx.status}
              </Badge>
            </h3>
            <div className="col-start-1 row-start-1">
              <MedicationList items={rx.items} />
            </div>
          </div>
          {rx.notes && <p className="whitespace-pre-wrap break-words">{rx.notes}</p>}
          {canAuthor && (rx.status === 'draft' || rx.status === 'active') && (
            <div className="flex flex-wrap gap-2">
              {rx.status === 'draft' && open && (
                <Button
                  type="button"
                  tone="quiet"
                  disabled={change.isPending || !!editing}
                  onClick={() => {
                    change.reset();
                    setEditing(rx);
                  }}
                >
                  Edit draft
                </Button>
              )}
              {rx.status === 'draft' && open && (
                <Button
                  type="button"
                  disabled={!hydrated || change.isPending || !!editing}
                  onClick={() => transition(rx.id, 'sign')}
                >
                  Sign prescription
                </Button>
              )}
              {rx.status === 'active' && (
                <Button
                  type="button"
                  tone="quiet"
                  disabled={!hydrated || change.isPending || !!editing}
                  onClick={() => transition(rx.id, 'complete')}
                >
                  Mark prescription completed
                </Button>
              )}
              <Button
                type="button"
                tone="quiet"
                disabled={!hydrated || change.isPending || !!editing}
                onClick={() => transition(rx.id, 'cancel')}
              >
                Cancel prescription
              </Button>
            </div>
          )}
        </section>
      ))}
      {!editing && change.isError && <LoadError error={change.error} />}
      {canAuthor &&
        open &&
        (editing ? (
          <PrescriptionForm
            key={editing === 'new' ? 'new' : editing.id}
            initial={editing === 'new' ? undefined : editing}
            busy={change.isPending}
            error={change.error}
            onCancel={() => {
              change.reset();
              setEditing(undefined);
            }}
            onSave={(body, onError) =>
              void run(() =>
                change.mutateAsync(
                  { body, id: editing === 'new' ? undefined : editing.id },
                  { onError },
                ),
              )
            }
          />
        ) : (
          <Button
            type="button"
            tone="quiet"
            className="justify-self-start"
            disabled={!hydrated || change.isPending}
            onClick={() => {
              change.reset();
              setEditing('new');
            }}
          >
            New prescription
          </Button>
        ))}
    </Card>
  );
}
