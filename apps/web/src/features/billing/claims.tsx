'use client';
import { when } from '@/features/portal/common';

import { minorToInput } from '@clinik/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { useHydrated } from '@/components/auth/use-hydrated';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { rowLink, Table, TableCell, TableHead, TableRow } from '@/components/ui/table';
import { clinicKey } from '@/features/m1/clinic-data';
import { hasPermission } from '@/features/m1/permissions';
import { KeptRows } from '@/features/m1/kept-rows';
import { useRowScope } from '@/features/m1/row-scope';
import { clinicPath, useClinic } from '@/features/m1/shell';
import {
  Dialog,
  Empty,
  Heading,
  LoadError,
  Notice,
  ReadError,
  Unavailable,
  textField,
} from '@/features/m1/ui';
import { apiClient } from '@/lib/api-client/client';
import {
  isForbiddenResponse,
  isProblem,
  problemFieldErrors,
  problemMessage,
  resourceData,
} from '@/lib/api-client/problems';
import { useSingleFlightSubmit } from '@/lib/use-single-flight-submit';
import {
  claimStatusLabel,
  idParams,
  orgParams,
  useClaim,
  useClaims,
  useRefreshBilling,
  type Claim,
  type ClaimDecision,
  type ClaimStatus,
  type Invoice,
} from './billing-data';
import { AmountField, ClaimStatusBadge, Money, readAmount } from './billing-ui';

const statuses = Object.keys(claimStatusLabel) as ClaimStatus[];
export const claimPath = (clinic: string, id: string) =>
  `${clinic}/billing/claims/${encodeURIComponent(id)}`;

export function Claims() {
  const { membership, roles } = useClinic();
  const orgId = membership.organizationId;
  const clinic = clinicPath(membership.organizationSlug);
  const [status, setStatus] = useState<ClaimStatus | ''>('');
  const claims = useClaims(orgId, status || undefined);
  const scope = useRowScope();
  if (!hasPermission(roles, 'claims.access') || isForbiddenResponse(claims.error))
    return <Unavailable />;
  return (
    <>
      <Heading title="Insurance claims" />
      <Card className="mb-4">
        <FormField label="Status" className="sm:max-w-xs">
          {(props) => (
            <Select
              {...props}
              value={status}
              onChange={(event) =>
                setStatus(statuses.find((value) => value === event.currentTarget.value) ?? '')
              }
            >
              <option value="">All statuses</option>
              {statuses.map((value) => (
                <option key={value} value={value}>
                  {claimStatusLabel[value]}
                </option>
              ))}
            </Select>
          )}
        </FormField>
      </Card>
      <KeptRows scope={scope} queries={[claims]} loading="Loading claims">
        {claims.data &&
          (claims.data.length === 0 ? (
            <Empty>No claims.</Empty>
          ) : (
            <Table stack aria-label="Insurance claims">
              <thead>
                <TableRow>
                  <TableHead scope="col">Claim</TableHead>
                  <TableHead scope="col">Invoice</TableHead>
                  <TableHead scope="col">Patient</TableHead>
                  <TableHead scope="col">Payer</TableHead>
                  <TableHead scope="col">Status</TableHead>
                  <TableHead scope="col" className="text-right">
                    Claimed
                  </TableHead>
                  <TableHead scope="col" className="text-right">
                    Approved
                  </TableHead>
                </TableRow>
              </thead>
              <tbody>
                {claims.data.map((claim) => (
                  <TableRow key={claim.id}>
                    <TableHead scope="row" place="title">
                      <Link className={rowLink} prefetch={false} href={claimPath(clinic, claim.id)}>
                        {claim.claimNumber}
                      </Link>
                    </TableHead>
                    <TableCell label="Invoice">{claim.invoiceNumber}</TableCell>
                    <TableCell place="detail">{claim.patientName}</TableCell>
                    <TableCell label="Payer">{claim.payerName}</TableCell>
                    <TableCell place="status">
                      <ClaimStatusBadge status={claim.status} />
                    </TableCell>
                    <TableCell place="value" label="Claimed" className="text-right font-semibold">
                      <Money minor={claim.amountClaimedMinor} />
                    </TableCell>
                    <TableCell label="Approved" className="text-right">
                      {claim.amountApprovedMinor === null ? (
                        '—'
                      ) : (
                        <Money minor={claim.amountApprovedMinor} />
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </tbody>
            </Table>
          ))}
      </KeptRows>
    </>
  );
}

export function NewClaimDialog({ invoice, onClose }: { invoice: Invoice; onClose: () => void }) {
  const { membership } = useClinic();
  const orgId = membership.organizationId;
  const hydrated = useHydrated();
  const runSubmit = useSingleFlightSubmit();
  const refresh = useRefreshBilling(orgId);
  const [error, setError] = useState<string>();
  const policies = useQuery({
    queryKey: [...clinicKey(orgId), 'patients', 'policies', invoice.patientId, 'claim'],
    gcTime: 0,
    queryFn: async ({ signal }) =>
      resourceData(
        await apiClient.GET('/api/v1/orgs/{orgId}/patients/{patientId}/insurance-policies', {
          params: { path: { orgId, patientId: invoice.patientId } },
          signal,
        }),
      ),
  });
  const active = policies.data?.items.filter(({ status }) => status === 'active') ?? [];
  const save = useMutation({
    gcTime: 0,
    mutationFn: async (body: {
      insurancePolicyId: string;
      amountClaimedMinor: number;
      payerReference: string | null;
    }) =>
      resourceData(
        await apiClient.POST('/api/v1/orgs/{orgId}/insurance-claims', {
          params: orgParams(orgId),
          body: { invoiceId: invoice.id, ...body },
        }),
      ),
    onSuccess: async () => {
      await refresh();
      onClose();
    },
  });
  const serverField = problemFieldErrors(save.error).amountClaimedMinor;
  return (
    <Dialog title="New insurance claim" onClose={onClose} busy={save.isPending}>
      <form
        className="grid gap-4"
        method="post"
        aria-label="New insurance claim"
        aria-busy={save.isPending}
        autoComplete="off"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!hydrated || save.isPending) return;
          const data = new FormData(event.currentTarget);
          const amount = readAmount(data.get('amount'));
          const insurancePolicyId = textField(data, 'policy');
          if ('error' in amount || amount.minor > invoice.totalMinor) {
            setError('error' in amount ? amount.error : 'CLAIM_EXCEEDS_INVOICE');
            return;
          }
          setError(undefined);
          if (!insurancePolicyId) return;
          void runSubmit(() =>
            save.mutateAsync({
              insurancePolicyId,
              amountClaimedMinor: amount.minor,
              payerReference: textField(data, 'payerReference') || null,
            }),
          );
        }}
      >
        <fieldset className="m-0 grid min-w-0 gap-4 border-0 p-0" disabled={save.isPending}>
          {policies.isPending && <LoadingSkeleton label="Loading policies" rows={1} />}
          {policies.isError && <ReadError error={policies.error} />}
          {policies.isSuccess && active.length === 0 && (
            <p className="text-sm">This patient has no active insurance policy.</p>
          )}
          <FormField label="Policy">
            {(props) => (
              <Select {...props} name="policy" required>
                {active.map((policy) => (
                  <option key={policy.id} value={policy.id}>
                    {policy.payerName} · {policy.memberId}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
          <AmountField
            name="amount"
            label="Amount claimed"
            hint={`Up to the invoice total, in rupees`}
            defaultValue={minorToInput(invoice.totalMinor)}
            error={error ?? serverField}
          />
          <FormField label="Payer reference">
            {(props) => <Input {...props} name="payerReference" maxLength={100} />}
          </FormField>
        </fieldset>
        {save.isError && !serverField && <LoadError error={save.error} />}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" tone="quiet" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" disabled={!hydrated || save.isPending || active.length === 0}>
            Create claim
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

type Action =
  { kind: 'submit' } | { kind: 'decision'; status: ClaimDecision['status'] } | { kind: 'payment' };

function ClaimActionDialog({
  claim,
  action,
  onClose,
}: {
  claim: Claim;
  action: Action;
  onClose: () => void;
}) {
  const { membership } = useClinic();
  const orgId = membership.organizationId;
  const hydrated = useHydrated();
  const runSubmit = useSingleFlightSubmit();
  const refresh = useRefreshBilling(orgId);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    gcTime: 0,
    mutationFn: async (data: FormData) => {
      const params = idParams(orgId, claim.id);
      if (action.kind === 'submit')
        return resourceData(
          await apiClient.POST('/api/v1/orgs/{orgId}/insurance-claims/{id}/submit', { params }),
        );
      if (action.kind === 'payment')
        return resourceData(
          await apiClient.POST('/api/v1/orgs/{orgId}/insurance-claims/{id}/record-payment', {
            params,
            body: {},
          }),
        );
      const body: ClaimDecision = { status: action.status };
      if (action.status === 'partially_approved' || action.status === 'approved') {
        const amount = readAmount(data.get('approved'), { max: claim.amountClaimedMinor });
        if ('error' in amount) throw new FieldProblem({ amountApprovedMinor: amount.error });
        body.amountApprovedMinor = amount.minor;
      }
      if (action.status === 'rejected') {
        const reason = textField(data, 'reason');
        if (!reason) throw new FieldProblem({ rejectionReason: 'REASON_REQUIRED' });
        body.rejectionReason = reason;
      }
      return resourceData(
        await apiClient.POST('/api/v1/orgs/{orgId}/insurance-claims/{id}/record-decision', {
          params,
          body,
        }),
      );
    },
    onSuccess: async () => {
      await refresh();
      onClose();
    },
    onError: (error) => setErrors(error instanceof FieldProblem ? error.fields : {}),
  });
  const fields = { ...problemFieldErrors(save.error), ...errors };
  const title =
    action.kind === 'submit'
      ? 'Submit claim'
      : action.kind === 'payment'
        ? 'Record insurer payment'
        : `Record ${claimStatusLabel[action.status].toLowerCase()}`;
  return (
    <Dialog title={title} onClose={onClose} busy={save.isPending}>
      <form
        className="grid gap-4"
        method="post"
        aria-label={title}
        aria-busy={save.isPending}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!hydrated || save.isPending) return;
          setErrors({});
          const data = new FormData(event.currentTarget);
          void runSubmit(() => save.mutateAsync(data));
        }}
      >
        <fieldset className="m-0 grid min-w-0 gap-4 border-0 p-0" disabled={save.isPending}>
          {action.kind === 'payment' && claim.amountApprovedMinor !== null && (
            <p className="text-sm">
              Records <Money minor={claim.amountApprovedMinor} /> from the insurer against the
              invoice.
            </p>
          )}
          {action.kind === 'decision' &&
            (action.status === 'approved' || action.status === 'partially_approved') && (
              <AmountField
                name="approved"
                label="Approved amount"
                defaultValue={minorToInput(claim.amountClaimedMinor)}
                error={fields.amountApprovedMinor}
              />
            )}
          {action.kind === 'decision' && action.status === 'rejected' && (
            <FormField
              label="Rejection reason"
              error={
                fields.rejectionReason
                  ? problemMessage({ code: fields.rejectionReason })
                  : undefined
              }
            >
              {(props) => <Input {...props} name="reason" maxLength={1000} required />}
            </FormField>
          )}
        </fieldset>
        {save.isError &&
          !(save.error instanceof FieldProblem) &&
          !Object.keys(problemFieldErrors(save.error)).length && <LoadError error={save.error} />}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" tone="quiet" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" disabled={!hydrated || save.isPending}>
            {title}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

class FieldProblem extends Error {
  constructor(readonly fields: Record<string, string>) {
    super('Invalid fields');
  }
}

const nextActions: Record<ClaimStatus, Action[]> = {
  draft: [{ kind: 'submit' }],
  submitted: [
    { kind: 'decision', status: 'in_review' },
    { kind: 'decision', status: 'approved' },
    { kind: 'decision', status: 'partially_approved' },
    { kind: 'decision', status: 'rejected' },
  ],
  in_review: [
    { kind: 'decision', status: 'approved' },
    { kind: 'decision', status: 'partially_approved' },
    { kind: 'decision', status: 'rejected' },
  ],
  approved: [{ kind: 'payment' }],
  partially_approved: [{ kind: 'payment' }],
  rejected: [],
  paid: [],
};

const actionLabel = (action: Action) =>
  action.kind === 'submit'
    ? 'Submit'
    : action.kind === 'payment'
      ? 'Record insurer payment'
      : `Mark ${claimStatusLabel[action.status].toLowerCase()}`;

export function ClaimDetail({ claimId }: { claimId: string }) {
  const { membership, roles } = useClinic();
  const orgId = membership.organizationId;
  const clinic = clinicPath(membership.organizationSlug);
  const claim = useClaim(orgId, claimId);
  const [action, setAction] = useState<Action>();
  if (
    !hasPermission(roles, 'claims.access') ||
    isForbiddenResponse(claim.error) ||
    isProblem(claim.error, 'NOT_FOUND')
  )
    return <Unavailable />;
  if (claim.isPending) return <LoadingSkeleton label="Loading claim" rows={4} />;
  if (claim.isError) return <ReadError error={claim.error} />;
  const data = claim.data;
  return (
    <>
      <Heading
        title={`Claim ${data.claimNumber}`}
        actions={
          <div className="flex flex-wrap gap-2">
            {nextActions[data.status].map((next, index) => (
              <Button
                key={actionLabel(next)}
                type="button"
                tone={
                  next.kind === 'decision' && next.status === 'rejected'
                    ? 'destructive'
                    : index
                      ? 'quiet'
                      : 'primary'
                }
                onClick={() => setAction(next)}
              >
                {actionLabel(next)}
              </Button>
            ))}
          </div>
        }
      />
      <Card className="mb-4 grid gap-1">
        <p className="m-0">
          <ClaimStatusBadge status={data.status} /> · {data.payerName} · {data.patientName}
        </p>
        <p className="m-0">
          Invoice{' '}
          <Link
            className={rowLink}
            prefetch={false}
            href={`${clinic}/billing/invoices/${encodeURIComponent(data.invoiceId)}`}
          >
            {data.invoiceNumber}
          </Link>{' '}
          · claimed <Money minor={data.amountClaimedMinor} />
          {data.amountApprovedMinor !== null && (
            <>
              {' '}
              · approved <Money minor={data.amountApprovedMinor} />
            </>
          )}
        </p>
        {data.rejectionReason && <p className="m-0">Rejected: {data.rejectionReason}</p>}
        {data.overpaidMinor > 0 && (
          <Notice alert>
            The insurer paid <Money minor={data.overpaidMinor} /> more than it approved.
          </Notice>
        )}
      </Card>
      <Card className="grid gap-2" aria-label="Status timeline">
        <CardTitle>Status timeline</CardTitle>
        <ol className="divide-y divide-border [&>li]:py-2.5 [&>li:last-child]:pb-0">
          {data.timeline.map((entry, index) => (
            <li key={`${entry.status}-${index}`}>
              {claimStatusLabel[entry.status]} ·{' '}
              <time dateTime={entry.at}>{when(entry.at, data.timezone)}</time>
            </li>
          ))}
        </ol>
      </Card>
      {action && (
        <ClaimActionDialog claim={data} action={action} onClose={() => setAction(undefined)} />
      )}
    </>
  );
}
