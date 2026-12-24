'use client';

import { displayName } from '@clinik/shared';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useHydrated } from '@/components/auth/use-hydrated';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { clinicKey } from '@/features/m1/clinic-data';
import { LoadError, LoadMore, Notice, ReadError, textField } from '@/features/m1/ui';
import { apiClient } from '@/lib/api-client/client';
import { problemMessage, resourceData } from '@/lib/api-client/problems';
import type { components } from '@/lib/api-client/schema';
import { useSingleFlightSubmit } from '@/lib/use-single-flight-submit';
import { patientParams } from './patient-data';
import { RegistryBadge } from './search';

type Policy = components['schemas']['PolicyDto'];
type PolicyInput = components['schemas']['CreatePolicyDto'];
const policyPath = '/api/v1/orgs/{orgId}/patients/{patientId}/insurance-policies';
const policyKey = (orgId: string, patientId: string) =>
  [...clinicKey(orgId), 'patients', 'policies', patientId] as const;

const policyFields = [
  { key: 'payerName', label: 'Payer', required: true, type: 'text' },
  { key: 'memberId', label: 'Member ID', required: true, type: 'text' },
  { key: 'planName', label: 'Plan', required: false, type: 'text' },
  { key: 'groupNumber', label: 'Group number', required: false, type: 'text' },
  { key: 'validFrom', label: 'Start date', required: false, type: 'date' },
  { key: 'validTo', label: 'End date', required: false, type: 'date' },
] as const;

function PolicyForm({
  orgId,
  patientId,
  policy,
  onClose,
}: {
  orgId: string;
  patientId: string;
  policy?: Policy;
  onClose: () => void;
}) {
  const cache = useQueryClient();
  const hydrated = useHydrated();
  const runSubmit = useSingleFlightSubmit();
  const [validation, setValidation] = useState<string>();
  const [dateError, setDateError] = useState(false);
  const save = useMutation({
    gcTime: 0,
    mutationFn: async (body: PolicyInput) =>
      resourceData(
        policy
          ? await apiClient.PATCH('/api/v1/orgs/{orgId}/insurance-policies/{policyId}', {
              params: { path: { orgId, policyId: policy.id } },
              body,
            })
          : await apiClient.POST(policyPath, { params: patientParams(orgId, patientId), body }),
      ),
    onSuccess: async () => {
      await cache.invalidateQueries({ queryKey: policyKey(orgId, patientId) });
      onClose();
    },
  });

  return (
    <form
      className="mt-3 grid gap-4 rounded-lg border border-border p-4"
      method="post"
      aria-label={policy ? 'Edit insurance policy' : 'Add insurance policy'}
      aria-busy={save.isPending}
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault();
        if (!hydrated || save.isPending) return;
        const data = new FormData(event.currentTarget);
        const payer = displayName.safeParse(textField(data, 'payerName'));
        const memberId = textField(data, 'memberId');
        const validFrom = textField(data, 'validFrom') || null;
        const validTo = textField(data, 'validTo') || null;
        const invalidDates = validFrom !== null && validTo !== null && validTo < validFrom;
        setDateError(invalidDates);
        if (!payer.success || !memberId) {
          setValidation(problemMessage({ code: 'INVALID_POLICY_MEMBER' }));
          return;
        }
        setValidation(undefined);
        if (invalidDates) return;
        void runSubmit(() =>
          save.mutateAsync({
            payerName: payer.data,
            memberId,
            planName: textField(data, 'planName') || null,
            groupNumber: textField(data, 'groupNumber') || null,
            validFrom,
            validTo,
            isPrimary: data.has('isPrimary'),
            status: data.get('status') === 'inactive' ? 'inactive' : 'active',
          }),
        );
      }}
    >
      <fieldset className="m-0 grid min-w-0 gap-4 border-0 p-0" disabled={save.isPending}>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {policyFields.map(({ key, label, required, type }) => (
            <FormField
              key={key}
              label={label}
              error={
                dateError && key === 'validTo'
                  ? problemMessage({ code: 'INVALID_POLICY_DATES' })
                  : undefined
              }
            >
              {(props) => (
                <Input
                  {...props}
                  name={key}
                  type={type}
                  required={required}
                  maxLength={200}
                  defaultValue={policy?.[key] ?? ''}
                />
              )}
            </FormField>
          ))}
          <FormField label="Status">
            {(props) => (
              <Select {...props} name="status" defaultValue={policy?.status ?? 'active'}>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </Select>
            )}
          </FormField>
        </div>
        <label className="flex items-center gap-2 text-sm font-semibold">
          <Checkbox name="isPrimary" defaultChecked={policy?.isPrimary} /> Primary policy
        </label>
      </fieldset>
      {validation && <Notice alert>{validation}</Notice>}
      {save.isError && <LoadError error={save.error} />}
      <div className="flex flex-wrap gap-2">
        <Button type="button" tone="quiet" onClick={onClose} disabled={save.isPending}>
          Cancel
        </Button>
        <Button type="submit" disabled={!hydrated || save.isPending}>
          {policy ? 'Save policy' : 'Add policy'}
        </Button>
      </div>
    </form>
  );
}

export function Insurance({
  orgId,
  patientId,
  canManage,
}: {
  orgId: string;
  patientId: string;
  canManage: boolean;
}) {
  const [editor, setEditor] = useState<{ policy?: Policy }>();
  const policies = useInfiniteQuery({
    queryKey: policyKey(orgId, patientId),
    gcTime: 0,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }) =>
      resourceData(
        await apiClient.GET(policyPath, {
          params: { ...patientParams(orgId, patientId), query: { cursor: pageParam } },
          signal,
        }),
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const items = policies.data?.pages.flatMap(({ items }) => items) ?? [];

  return (
    <Card
      className="grid justify-items-start gap-3 [&>*]:max-w-full [&>:is(ul,form)]:w-full"
      aria-label="Insurance"
    >
      <CardTitle>Insurance</CardTitle>
      {policies.isPending && <LoadingSkeleton label="Loading insurance policies." rows={2} />}
      {policies.isError && !policies.isFetchNextPageError && <ReadError error={policies.error} />}
      {policies.data && (!policies.isError || policies.isFetchNextPageError) && (
        <>
          {items.length === 0 ? (
            policies.isSuccess && (
              <p className="text-sm text-muted-foreground">No insurance policies.</p>
            )
          ) : (
            <ul className="divide-y divide-border">
              {items.map((policy) => (
                <li
                  className="grid justify-items-start gap-1 py-3 first:pt-0 wrap-anywhere [&>form]:w-full"
                  key={policy.id}
                >
                  <div>
                    <strong>{policy.payerName}</strong> <RegistryBadge value={policy.status} />{' '}
                    {policy.isPrimary && <RegistryBadge value="primary" />}
                  </div>
                  <p>
                    Member ID {policy.memberId}
                    {policy.planName && ` · ${policy.planName}`}
                  </p>
                  {policy.groupNumber && <p>Group {policy.groupNumber}</p>}
                  {(policy.validFrom || policy.validTo) && (
                    <p>
                      {policy.validFrom ?? '—'} to {policy.validTo ?? '—'}
                    </p>
                  )}
                  {canManage && !editor && (
                    <Button
                      type="button"
                      tone="quiet"
                      aria-label={`Edit policy for ${policy.payerName}`}
                      onClick={() => setEditor({ policy })}
                    >
                      Edit policy
                    </Button>
                  )}
                  {canManage && editor?.policy?.id === policy.id && (
                    <PolicyForm
                      orgId={orgId}
                      patientId={patientId}
                      policy={policy}
                      onClose={() => setEditor(undefined)}
                    />
                  )}
                </li>
              ))}
            </ul>
          )}
          {policies.hasNextPage && (
            <LoadMore
              load={() => void policies.fetchNextPage()}
              busy={policies.isFetching}
              error={policies.isFetchNextPageError ? policies.error : null}
            />
          )}
          {canManage &&
            (editor ? (
              !editor.policy && (
                <PolicyForm
                  orgId={orgId}
                  patientId={patientId}
                  onClose={() => setEditor(undefined)}
                />
              )
            ) : (
              <Button type="button" tone="quiet" onClick={() => setEditor({})}>
                Add policy
              </Button>
            ))}
        </>
      )}
    </Card>
  );
}
