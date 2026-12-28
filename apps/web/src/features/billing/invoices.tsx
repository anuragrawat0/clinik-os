'use client';

import {
  balanceMinor,
  invoiceTotals,
  MAX_INVOICE_ITEMS,
  MAX_INVOICE_SUBTOTAL_MINOR,
  MAX_QUANTITY,
  MAX_UNIT_PRICE_MINOR,
  minorToInput,
  parseInr,
} from '@clinik/shared';
import { useMutation } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';
import { useHydrated } from '@/components/auth/use-hydrated';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { rowLink, Table, TableCell, TableHead, TableRow } from '@/components/ui/table';
import { useBranches } from '@/features/m1/clinic-data';
import { canManageBranch, hasPermission } from '@/features/m1/permissions';
import { KeptRows } from '@/features/m1/kept-rows';
import { useRowScope } from '@/features/m1/row-scope';
import { clinicPath, useClinic } from '@/features/m1/shell';
import {
  Dialog,
  Empty,
  Heading,
  LoadError,
  LoadMore,
  Notice,
  ReadError,
  Unavailable,
  textField,
} from '@/features/m1/ui';
import { PatientSearch, patientName } from '@/features/patients/search';
import type { Patient } from '@/features/patients/patient-data';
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
  idParams,
  invoiceStatusLabel,
  orgParams,
  paymentMethodLabel,
  useInvoice,
  useInvoices,
  useRefreshBilling,
  useServiceCodes,
  type Invoice,
  type InvoiceItemInput,
  type InvoiceStatus,
  type ManualPayment,
  type PaymentResult,
  type ServiceCode,
} from './billing-data';
import { AmountField, ClaimStatusBadge, InvoiceStatusBadge, Money, readAmount } from './billing-ui';
import { NewClaimDialog } from './claims';

export const invoicePath = (clinic: string, id: string) =>
  `${clinic}/billing/invoices/${encodeURIComponent(id)}`;

const statuses: InvoiceStatus[] = ['draft', 'issued', 'partially_paid', 'paid', 'void'];

export function Invoices() {
  const { membership, roles } = useClinic();
  const orgId = membership.organizationId;
  const clinic = clinicPath(membership.organizationSlug);
  const [status, setStatus] = useState<InvoiceStatus | ''>('');
  const invoices = useInvoices(orgId, { status: status || undefined });
  const scope = useRowScope();
  if (!hasPermission(roles, 'invoice.read') || isForbiddenResponse(invoices.error))
    return <Unavailable />;
  const items = invoices.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <>
      <Heading
        title="Invoices"
        actions={
          hasPermission(roles, 'billing.front_desk') && (
            <Button asChild>
              <Link href={`${clinic}/billing/invoices/new`}>New invoice</Link>
            </Button>
          )
        }
      />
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
                  {invoiceStatusLabel[value]}
                </option>
              ))}
            </Select>
          )}
        </FormField>
      </Card>
      <KeptRows scope={scope} queries={[invoices]} loading="Loading invoices" rows={4}>
        {invoices.data && (
          <>
            {invoices.isSuccess && items.length === 0 && <Empty>No invoices.</Empty>}
            {items.length > 0 && (
              <Table stack aria-label="Invoices">
                <thead>
                  <TableRow>
                    <TableHead scope="col">Invoice</TableHead>
                    <TableHead scope="col">Patient</TableHead>
                    <TableHead scope="col">Branch</TableHead>
                    <TableHead scope="col">Status</TableHead>
                    <TableHead scope="col" className="text-right">
                      Total
                    </TableHead>
                    <TableHead scope="col" className="text-right">
                      Balance
                    </TableHead>
                  </TableRow>
                </thead>
                <tbody>
                  {items.map((invoice) => (
                    <TableRow key={invoice.id}>
                      <TableHead scope="row" place="title">
                        <Link
                          className={rowLink}
                          prefetch={false}
                          href={invoicePath(clinic, invoice.id)}
                        >
                          {invoice.invoiceNumber ?? 'Draft'}
                        </Link>
                      </TableHead>
                      <TableCell place="detail">
                        {invoice.patientName} · {invoice.mrn}
                      </TableCell>
                      <TableCell>{invoice.branch}</TableCell>
                      <TableCell place="status">
                        <InvoiceStatusBadge status={invoice.status} />
                      </TableCell>
                      <TableCell label="Total" className="text-right">
                        <Money minor={invoice.totalMinor} />
                      </TableCell>
                      <TableCell place="value" label="Balance" className="text-right font-semibold">
                        <Money minor={invoice.balanceMinor} />
                      </TableCell>
                    </TableRow>
                  ))}
                </tbody>
              </Table>
            )}
            {invoices.hasNextPage && (
              <LoadMore
                load={() => void invoices.fetchNextPage()}
                busy={invoices.isFetching}
                error={invoices.isFetchNextPageError ? invoices.error : null}
              />
            )}
          </>
        )}
      </KeptRows>
    </>
  );
}

/**
 * Dashboard widget: open balances (issued or partially paid). `allBranches` explains, next to a
 * branch picker, that this list does not follow the picker.
 */
export function UnpaidInvoices({ allBranches = false }: { allBranches?: boolean }) {
  const { membership, roles } = useClinic();
  const orgId = membership.organizationId;
  const clinic = clinicPath(membership.organizationSlug);
  const allowed = hasPermission(roles, 'invoice.read');
  const invoices = useInvoices(orgId, { unpaid: true, limit: 5 }, allowed);
  if (!allowed) return null;
  const items = invoices.data?.pages[0]?.items ?? [];
  return (
    <Card className="grid content-start gap-2.5" aria-label="Unpaid invoices">
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <div>
          <CardTitle>Unpaid invoices</CardTitle>
          {allBranches && (
            <p className="m-0 text-xs text-subtle-foreground">From all branches you can see</p>
          )}
        </div>
        <Link
          className="inline-flex min-h-11 items-center font-semibold text-primary hover:underline"
          href={`${clinic}/billing/invoices`}
        >
          All invoices
        </Link>
      </div>
      {invoices.isPending && <LoadingSkeleton label="Loading unpaid invoices" rows={2} />}
      {invoices.isError && <ReadError error={invoices.error} />}
      {invoices.isSuccess && items.length === 0 && (
        <p className="m-0 text-muted-foreground">No unpaid invoices.</p>
      )}
      {items.length > 0 && (
        <Table flush stack aria-label="Unpaid invoices">
          <thead>
            <TableRow>
              <TableHead scope="col">Invoice</TableHead>
              <TableHead scope="col">Patient</TableHead>
              <TableHead scope="col">Status</TableHead>
              <TableHead scope="col" className="text-right">
                Balance
              </TableHead>
            </TableRow>
          </thead>
          <tbody>
            {items.map((invoice) => (
              <TableRow key={invoice.id}>
                <TableCell place="title" className="py-0">
                  <Link className={rowLink} prefetch={false} href={invoicePath(clinic, invoice.id)}>
                    {invoice.invoiceNumber}
                  </Link>
                </TableCell>
                <TableCell place="detail">{invoice.patientName}</TableCell>
                <TableCell place="status">{invoiceStatusLabel[invoice.status]}</TableCell>
                <TableCell place="value" className="text-right font-semibold">
                  <Money minor={invoice.balanceMinor} />
                </TableCell>
              </TableRow>
            ))}
          </tbody>
        </Table>
      )}
    </Card>
  );
}

type Line =
  | { key: string; kind: 'catalogue'; serviceCodeId: string; quantity: string }
  | { key: string; kind: 'custom'; description: string; price: string; quantity: string };

interface ResolvedLine {
  input?: InvoiceItemInput;
  unitPriceMinor?: number;
  quantity?: number;
  errors: Partial<Record<'serviceCodeId' | 'description' | 'unitPriceMinor' | 'quantity', string>>;
}

function readQuantity(value: string): number | undefined {
  if (!/^\d{1,4}$/.test(value.trim())) return undefined;
  const quantity = Number(value);
  return quantity >= 1 && quantity <= MAX_QUANTITY ? quantity : undefined;
}

function resolveLine(line: Line, codes: readonly ServiceCode[]): ResolvedLine {
  const quantity = readQuantity(line.quantity);
  const errors: ResolvedLine['errors'] = quantity ? {} : { quantity: 'INVALID_QUANTITY' };
  if (line.kind === 'catalogue') {
    const code = codes.find(({ id }) => id === line.serviceCodeId);
    if (!code) errors.serviceCodeId = 'SERVICE_CODE_INACTIVE';
    return {
      errors,
      quantity,
      unitPriceMinor: code?.unitPriceMinor,
      input: code && quantity ? { serviceCodeId: code.id, quantity } : undefined,
    };
  }
  const description = line.description.trim();
  const price = parseInr(line.price, MAX_UNIT_PRICE_MINOR);
  if (!description || description.length > 300) errors.description = 'INVALID_DESCRIPTION';
  if (price === null) errors.unitPriceMinor = 'INVALID_AMOUNT';
  return {
    errors,
    quantity,
    unitPriceMinor: price ?? undefined,
    input:
      description && price !== null && quantity
        ? { description, unitPriceMinor: price, quantity }
        : undefined,
  };
}

let lineCounter = 0;
const newLine = (kind: Line['kind']): Line =>
  kind === 'catalogue'
    ? { key: `line-${++lineCounter}`, kind, serviceCodeId: '', quantity: '1' }
    : { key: `line-${++lineCounter}`, kind, description: '', price: '', quantity: '1' };

function linesFrom(invoice: Invoice): Line[] {
  return invoice.items.map((item) => ({
    key: `line-${++lineCounter}`,
    kind: 'custom',
    description: item.description,
    price: minorToInput(item.unitPriceMinor),
    quantity: String(item.quantity),
  }));
}

/** Draft builder: live totals use the same integer maths as the server (D61). */
export function InvoiceBuilder({ draft }: { draft?: Invoice }) {
  const { membership, roles } = useClinic();
  const orgId = membership.organizationId;
  const clinic = clinicPath(membership.organizationSlug);
  const router = useRouter();
  const hydrated = useHydrated();
  const runSubmit = useSingleFlightSubmit();
  const refresh = useRefreshBilling(orgId);
  const branches = useBranches(orgId);
  const codes = useServiceCodes(orgId);
  const [patient, setPatient] = useState<Pick<Patient, 'id' | 'firstName' | 'lastName'>>();
  const [branchId, setBranchId] = useState(draft?.branchId ?? '');
  const [lines, setLines] = useState<Line[]>(() =>
    draft ? linesFrom(draft) : [newLine('catalogue')],
  );
  const [discount, setDiscount] = useState(draft ? minorToInput(draft.discountMinor) : '0');
  const [showErrors, setShowErrors] = useState(false);
  const totalsId = useId();
  const billable = (branches.data ?? []).filter(
    ({ id, status }) => status === 'active' && canManageBranch(roles, 'billing.front_desk', id),
  );
  const resolved = lines.map((line) => resolveLine(line, codes.data ?? []));
  const discountMinor = parseInr(discount, MAX_INVOICE_SUBTOTAL_MINOR);
  const totals =
    resolved.every(({ unitPriceMinor, quantity }) => unitPriceMinor !== undefined && quantity) &&
    discountMinor !== null
      ? invoiceTotals(
          resolved.map(({ unitPriceMinor, quantity }) => ({
            unitPriceMinor: unitPriceMinor!,
            quantity: quantity!,
          })),
          discountMinor,
        )
      : undefined;
  const discountError =
    discountMinor === null
      ? 'INVALID_AMOUNT'
      : totals === 'DISCOUNT_EXCEEDS_SUBTOTAL'
        ? 'DISCOUNT_EXCEEDS_SUBTOTAL'
        : undefined;
  const save = useMutation({
    gcTime: 0,
    mutationFn: async (items: InvoiceItemInput[]) =>
      resourceData(
        draft
          ? await apiClient.PATCH('/api/v1/orgs/{orgId}/invoices/{id}', {
              params: {
                ...idParams(orgId, draft.id),
                header: { 'If-Match': `"${draft.version}"` },
              },
              body: { items, discountMinor: discountMinor ?? 0 },
            })
          : await apiClient.POST('/api/v1/orgs/{orgId}/invoices', {
              params: orgParams(orgId),
              body: { branchId, patientId: patient!.id, items, discountMinor: discountMinor ?? 0 },
            }),
      ),
    onSuccess: async (invoice) => {
      await refresh();
      router.push(invoicePath(clinic, invoice.id));
    },
  });
  const serverFields = problemFieldErrors(save.error);
  if (!hasPermission(roles, 'billing.front_desk')) return <Unavailable />;
  const update = (key: string, change: Partial<Line>) =>
    setLines((current) =>
      current.map((line) => (line.key === key ? ({ ...line, ...change } as Line) : line)),
    );
  const message = (code?: string) => (code ? problemMessage({ code }) : undefined);
  const blocked = !hydrated || save.isPending || (!draft && (!patient || !branchId));
  return (
    <>
      <Heading title={draft ? 'Edit draft invoice' : 'New invoice'} />
      {!draft && (
        <Card className="mb-4 grid gap-4">
          <CardTitle>Patient and branch</CardTitle>
          {patient ? (
            <p className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-panel py-2 pr-2 pl-3.5">
              {patientName(patient)}{' '}
              <Button
                type="button"
                tone="quiet"
                size="sm"
                disabled={save.isPending}
                onClick={() => setPatient(undefined)}
              >
                Change
              </Button>
            </p>
          ) : (
            <PatientSearch
              orgId={orgId}
              clinic={clinic}
              disabled={save.isPending}
              picker={{ excludedId: '', selectedId: undefined, onSelect: setPatient }}
            />
          )}
          {branches.isError && <ReadError error={branches.error} />}
          <FormField label="Branch">
            {(props) => (
              <Select
                {...props}
                value={branchId}
                disabled={save.isPending}
                onChange={(event) => setBranchId(event.currentTarget.value)}
              >
                <option value="">Choose a branch</option>
                {billable.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
        </Card>
      )}
      <form
        className="grid gap-4"
        method="post"
        aria-label="Invoice lines"
        aria-busy={save.isPending}
        autoComplete="off"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          setShowErrors(true);
          if (blocked) return;
          const items = resolved.map(({ input }) => input);
          if (items.some((item) => !item) || discountError || typeof totals !== 'object') return;
          void runSubmit(() => save.mutateAsync(items as InvoiceItemInput[]));
        }}
      >
        <fieldset className="m-0 grid min-w-0 gap-4 border-0 p-0" disabled={save.isPending}>
          {codes.isError && <ReadError error={codes.error} />}
          {lines.map((line, index) => {
            const { errors } = resolved[index]!;
            const show = (field: keyof ResolvedLine['errors']) =>
              showErrors ? message(errors[field]) : undefined;
            const lineTotal = typeof totals === 'object' ? totals.lines[index] : undefined;
            return (
              <Card key={line.key} className="grid gap-3" aria-label={`Line ${index + 1}`}>
                <div className="grid gap-3 sm:grid-cols-4">
                  {line.kind === 'catalogue' ? (
                    <FormField
                      label="Service"
                      error={show('serviceCodeId')}
                      className="sm:col-span-2"
                    >
                      {(props) => (
                        <Select
                          {...props}
                          value={line.serviceCodeId}
                          onChange={(event) =>
                            update(line.key, { serviceCodeId: event.currentTarget.value })
                          }
                        >
                          <option value="">Choose a service</option>
                          {codes.data?.map((code) => (
                            <option key={code.id} value={code.id}>
                              {code.code} · {code.name}
                            </option>
                          ))}
                        </Select>
                      )}
                    </FormField>
                  ) : (
                    <>
                      <FormField label="Description" error={show('description')}>
                        {(props) => (
                          <Input
                            {...props}
                            value={line.description}
                            maxLength={300}
                            onChange={(event) =>
                              update(line.key, { description: event.currentTarget.value })
                            }
                          />
                        )}
                      </FormField>
                      <FormField label="Unit price (₹)" error={show('unitPriceMinor')}>
                        {(props) => (
                          <Input
                            {...props}
                            inputMode="decimal"
                            value={line.price}
                            maxLength={20}
                            onChange={(event) =>
                              update(line.key, { price: event.currentTarget.value })
                            }
                          />
                        )}
                      </FormField>
                    </>
                  )}
                  <FormField label="Quantity" error={show('quantity')}>
                    {(props) => (
                      <Input
                        {...props}
                        inputMode="numeric"
                        value={line.quantity}
                        maxLength={4}
                        onChange={(event) =>
                          update(line.key, { quantity: event.currentTarget.value })
                        }
                      />
                    )}
                  </FormField>
                  <div className="grid content-end gap-1 text-sm">
                    <span className="text-muted-foreground">Line total</span>
                    {lineTotal !== undefined ? <Money minor={lineTotal} /> : <span>—</span>}
                  </div>
                </div>
                <div>
                  <Button
                    type="button"
                    tone="quiet"
                    size="sm"
                    onClick={() =>
                      setLines((current) => current.filter(({ key }) => key !== line.key))
                    }
                  >
                    Remove line
                  </Button>
                </div>
              </Card>
            );
          })}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              tone="quiet"
              disabled={lines.length >= MAX_INVOICE_ITEMS}
              onClick={() => setLines((current) => [...current, newLine('catalogue')])}
            >
              Add service
            </Button>
            <Button
              type="button"
              tone="quiet"
              disabled={lines.length >= MAX_INVOICE_ITEMS}
              onClick={() => setLines((current) => [...current, newLine('custom')])}
            >
              Add custom line
            </Button>
          </div>
          <div className="max-w-xs">
            <AmountField
              name="discount"
              label="Discount"
              defaultValue={discount}
              error={
                showErrors || discountError === 'DISCOUNT_EXCEEDS_SUBTOTAL'
                  ? discountError
                  : undefined
              }
              onValue={setDiscount}
            />
          </div>
        </fieldset>
        <dl
          id={totalsId}
          aria-label="Totals"
          aria-live="polite"
          className="grid w-full max-w-sm grid-cols-2 gap-1.5 rounded-xl bg-card p-4 sm:p-[22px]"
        >
          <dt>Subtotal</dt>
          <dd className="m-0 text-right">
            {typeof totals === 'object' ? <Money minor={totals.subtotalMinor} /> : '—'}
          </dd>
          <dt>Discount</dt>
          <dd className="m-0 text-right">
            {typeof totals === 'object' ? <Money minor={totals.discountMinor} /> : '—'}
          </dd>
          <dt className="font-semibold">Total</dt>
          <dd className="m-0 text-right font-semibold">
            {typeof totals === 'object' ? <Money minor={totals.totalMinor} /> : '—'}
          </dd>
        </dl>
        {Object.keys(serverFields).length > 0 && (
          <Notice alert>
            {Object.values(serverFields)
              .map((code) => problemMessage({ code }))
              .join(' ')}
          </Notice>
        )}
        {save.isError && <LoadError error={save.error} />}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={blocked} aria-describedby={totalsId}>
            {draft ? 'Save draft' : 'Create draft'}
          </Button>
        </div>
      </form>
    </>
  );
}

function RecordPaymentDialog({ invoice, onClose }: { invoice: Invoice; onClose: () => void }) {
  const { membership } = useClinic();
  const orgId = membership.organizationId;
  const hydrated = useHydrated();
  const runSubmit = useSingleFlightSubmit();
  const refresh = useRefreshBilling(orgId);
  const balance = balanceMinor(invoice);
  const [amount, setAmount] = useState(minorToInput(balance));
  const [error, setError] = useState<string>();
  const [result, setResult] = useState<PaymentResult>();
  const typed = parseInr(amount);
  const overBy = typed !== null && typed > balance ? typed - balance : 0;
  const save = useMutation({
    gcTime: 0,
    mutationFn: async (body: ManualPayment) =>
      resourceData(
        await apiClient.POST('/api/v1/orgs/{orgId}/invoices/{id}/payments', {
          params: idParams(orgId, invoice.id),
          body,
        }),
      ),
    onSuccess: async (payment) => {
      await refresh();
      if (payment.overpayment) setResult(payment);
      else onClose();
    },
  });
  const serverField = problemFieldErrors(save.error).amountMinor;
  return (
    <Dialog title="Record payment" onClose={onClose} busy={save.isPending}>
      {result ? (
        <div className="grid gap-3">
          <Notice alert>
            Overpaid by <Money minor={result.invoice.overpaidMinor} />. Refund the difference
            outside Clinik OS.
          </Notice>
          <Button type="button" onClick={onClose}>
            Done
          </Button>
        </div>
      ) : (
        <form
          className="grid gap-4"
          method="post"
          aria-label="Record payment"
          aria-busy={save.isPending}
          autoComplete="off"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (!hydrated || save.isPending) return;
            const data = new FormData(event.currentTarget);
            const parsed = readAmount(data.get('amount'));
            const method = (['cash', 'card_terminal', 'bank_transfer'] as const).find(
              (value) => value === data.get('method'),
            );
            if ('error' in parsed) {
              setError(parsed.error);
              return;
            }
            setError(undefined);
            if (!method) return;
            void runSubmit(() => save.mutateAsync({ amountMinor: parsed.minor, method }));
          }}
        >
          <fieldset className="m-0 grid min-w-0 gap-4 border-0 p-0" disabled={save.isPending}>
            <p className="text-sm">
              Balance <Money minor={balance} />
            </p>
            <AmountField
              name="amount"
              label="Amount"
              defaultValue={amount}
              error={error ?? serverField}
              onValue={setAmount}
            />
            {overBy > 0 && (
              <Notice alert>
                This is <Money minor={overBy} /> more than the balance. The overpayment will be
                flagged for a refund.
              </Notice>
            )}
            <FormField label="Method">
              {(props) => (
                <Select {...props} name="method" defaultValue="cash">
                  {(['cash', 'card_terminal', 'bank_transfer'] as const).map((method) => (
                    <option key={method} value={method}>
                      {paymentMethodLabel[method]}
                    </option>
                  ))}
                </Select>
              )}
            </FormField>
          </fieldset>
          {save.isError && !serverField && <LoadError error={save.error} />}
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" tone="quiet" onClick={onClose} disabled={save.isPending}>
              Cancel
            </Button>
            <Button type="submit" disabled={!hydrated || save.isPending}>
              Record payment
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

function VoidDialog({ invoice, onClose }: { invoice: Invoice; onClose: () => void }) {
  const { membership } = useClinic();
  const orgId = membership.organizationId;
  const hydrated = useHydrated();
  const runSubmit = useSingleFlightSubmit();
  const refresh = useRefreshBilling(orgId);
  const [error, setError] = useState<string>();
  const save = useMutation({
    gcTime: 0,
    mutationFn: async (reason: string) =>
      resourceData(
        await apiClient.POST('/api/v1/orgs/{orgId}/invoices/{id}/void', {
          params: idParams(orgId, invoice.id),
          body: { reason },
        }),
      ),
    onSuccess: async () => {
      await refresh();
      onClose();
    },
  });
  const serverField = problemFieldErrors(save.error).reason;
  return (
    <Dialog title="Void invoice" onClose={onClose} busy={save.isPending}>
      <form
        className="grid gap-4"
        method="post"
        aria-label="Void invoice"
        aria-busy={save.isPending}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!hydrated || save.isPending) return;
          const reason = textField(new FormData(event.currentTarget), 'reason');
          if (!reason || reason.length > 500) {
            setError('REASON_REQUIRED');
            return;
          }
          setError(undefined);
          void runSubmit(() => save.mutateAsync(reason));
        }}
      >
        <p className="text-sm">A void invoice cannot be paid or changed.</p>
        <FormField
          label="Reason"
          error={error || serverField ? problemMessage({ code: error ?? serverField! }) : undefined}
        >
          {(props) => <Input {...props} name="reason" maxLength={500} required />}
        </FormField>
        {save.isError && !serverField && <LoadError error={save.error} />}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" tone="quiet" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" tone="destructive" disabled={!hydrated || save.isPending}>
            Void invoice
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function IssueDialog({ invoice, onClose }: { invoice: Invoice; onClose: () => void }) {
  const { membership } = useClinic();
  const orgId = membership.organizationId;
  const runSubmit = useSingleFlightSubmit();
  const refresh = useRefreshBilling(orgId);
  const save = useMutation({
    gcTime: 0,
    mutationFn: async () =>
      resourceData(
        await apiClient.POST('/api/v1/orgs/{orgId}/invoices/{id}/issue', {
          params: idParams(orgId, invoice.id),
        }),
      ),
    onSuccess: async () => {
      await refresh();
      onClose();
    },
  });
  return (
    <Dialog
      title="Issue invoice"
      onClose={onClose}
      busy={save.isPending}
      confirmation={{
        message: 'After issue, the lines and amounts cannot be changed.',
        cancel: 'Keep as draft',
        action: (
          <Button
            type="button"
            disabled={save.isPending}
            onClick={() => void runSubmit(() => save.mutateAsync())}
          >
            Issue invoice
          </Button>
        ),
      }}
    >
      <p className="text-sm">
        Total <Money minor={invoice.totalMinor} />
      </p>
      {save.isError && <LoadError error={save.error} />}
    </Dialog>
  );
}

export function InvoiceDetail({ invoiceId }: { invoiceId: string }) {
  const { membership, roles } = useClinic();
  const orgId = membership.organizationId;
  const clinic = clinicPath(membership.organizationSlug);
  const router = useRouter();
  const runSubmit = useSingleFlightSubmit();
  const refresh = useRefreshBilling(orgId);
  const invoice = useInvoice(orgId, invoiceId);
  const [dialog, setDialog] = useState<'pay' | 'void' | 'issue' | 'claim' | 'edit'>();
  const remove = useMutation({
    gcTime: 0,
    mutationFn: async () =>
      resourceData(
        await apiClient.DELETE('/api/v1/orgs/{orgId}/invoices/{id}', {
          params: idParams(orgId, invoiceId),
        }),
      ),
    onSuccess: async () => {
      await refresh();
      router.push(`${clinic}/billing/invoices`);
    },
  });
  if (
    !hasPermission(roles, 'invoice.read') ||
    isForbiddenResponse(invoice.error) ||
    isProblem(invoice.error, 'NOT_FOUND')
  )
    return <Unavailable />;
  if (invoice.isPending) return <LoadingSkeleton label="Loading invoice" rows={5} />;
  if (invoice.isError) return <ReadError error={invoice.error} />;
  const data = invoice.data;
  if (dialog === 'edit') return <InvoiceBuilder draft={data} />;
  const frontDesk = canManageBranch(roles, 'billing.front_desk', data.branchId);
  const financial = canManageBranch(roles, 'billing.financial.manage', data.branchId);
  const claims = canManageBranch(roles, 'claims.access', data.branchId);
  const payable = data.status === 'issued' || data.status === 'partially_paid';
  return (
    <>
      <Heading
        title={data.invoiceNumber ? `Invoice ${data.invoiceNumber}` : 'Draft invoice'}
        actions={
          <div className="flex flex-wrap gap-2">
            {data.status === 'draft' && frontDesk && (
              <>
                <Button type="button" tone="quiet" onClick={() => setDialog('edit')}>
                  Edit draft
                </Button>
                <Button
                  type="button"
                  tone="quiet"
                  disabled={remove.isPending}
                  onClick={() => void runSubmit(() => remove.mutateAsync())}
                >
                  Delete draft
                </Button>
                <Button type="button" onClick={() => setDialog('issue')}>
                  Issue
                </Button>
              </>
            )}
            {payable && frontDesk && (
              <Button type="button" onClick={() => setDialog('pay')}>
                Record payment
              </Button>
            )}
            {data.status !== 'draft' && data.status !== 'void' && claims && (
              <Button type="button" tone="quiet" onClick={() => setDialog('claim')}>
                New insurance claim
              </Button>
            )}
            {data.status === 'issued' && financial && (
              <Button type="button" tone="destructive" onClick={() => setDialog('void')}>
                Void
              </Button>
            )}
          </div>
        }
      />
      {remove.isError && <LoadError error={remove.error} />}
      <Card className="mb-4 grid gap-2">
        <p className="m-0">
          <InvoiceStatusBadge status={data.status} /> · {data.patientName} · {data.mrn} ·{' '}
          {data.branch}
        </p>
        {data.status === 'void' && <p className="m-0">Void: {data.voidReason}</p>}
        {data.overpaidMinor > 0 && (
          <Notice alert>
            Overpaid by <Money minor={data.overpaidMinor} />. Refund due.
          </Notice>
        )}
      </Card>
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(340px,2fr)] xl:grid-rows-[auto_1fr]">
        <Card className="grid gap-4 xl:row-span-2">
          <Table flush stack aria-label="Invoice lines">
            <thead>
              <TableRow>
                <TableHead scope="col">Description</TableHead>
                <TableHead scope="col">Quantity</TableHead>
                <TableHead scope="col" className="text-right">
                  Unit price
                </TableHead>
                <TableHead scope="col" className="text-right">
                  Line total
                </TableHead>
              </TableRow>
            </thead>
            <tbody>
              {data.items.map((item) => (
                <TableRow key={item.id}>
                  <TableCell place="title" className="font-medium">
                    {item.description}
                  </TableCell>
                  <TableCell place="detail" label="Quantity">
                    {item.quantity}
                  </TableCell>
                  <TableCell place="status" label="Unit price" className="text-right">
                    <Money minor={item.unitPriceMinor} />
                  </TableCell>
                  <TableCell place="value" className="text-right font-semibold">
                    <Money minor={item.lineSubtotalMinor} />
                  </TableCell>
                </TableRow>
              ))}
            </tbody>
          </Table>
          <dl
            aria-label="Invoice totals"
            className="ml-auto grid w-full max-w-xs grid-cols-2 gap-1.5 border-t border-border pt-4"
          >
            <dt>Subtotal</dt>
            <dd className="m-0 text-right">
              <Money minor={data.subtotalMinor} />
            </dd>
            <dt>Discount</dt>
            <dd className="m-0 text-right">
              <Money minor={data.discountMinor} />
            </dd>
            <dt className="font-semibold">Total</dt>
            <dd className="m-0 text-right font-semibold">
              <Money minor={data.totalMinor} />
            </dd>
            <dt>Paid</dt>
            <dd className="m-0 text-right">
              <Money minor={data.amountPaidMinor} />
            </dd>
            <dt className="text-lg font-semibold">Balance</dt>
            <dd className="text-right text-lg font-semibold">
              <Money minor={data.balanceMinor} />
            </dd>
          </dl>
        </Card>
        <Card className="grid gap-2" aria-label="Payments">
          <CardTitle>Payments</CardTitle>
          {data.payments.length === 0 ? (
            <p className="text-sm text-muted-foreground">No payments.</p>
          ) : (
            <ul className="divide-y divide-border [&>li]:py-2.5 [&>li:last-child]:pb-0">
              {data.payments.map((payment) => (
                <li key={payment.id}>
                  <Money minor={payment.amountMinor} /> · {paymentMethodLabel[payment.method]} ·{' '}
                  {payment.status}
                  {payment.needsRefund && ' · refund due'}
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card className="grid gap-2" aria-label="Insurance claims">
          <CardTitle>Insurance claims</CardTitle>
          {data.claims.length === 0 ? (
            <p className="text-sm text-muted-foreground">No claims.</p>
          ) : (
            <ul className="divide-y divide-border [&>li]:py-2.5 [&>li:last-child]:pb-0">
              {data.claims.map((claim) => (
                <li key={claim.id}>
                  <Link
                    className={rowLink}
                    prefetch={false}
                    href={`${clinic}/billing/claims/${encodeURIComponent(claim.id)}`}
                  >
                    {claim.claimNumber}
                  </Link>{' '}
                  <ClaimStatusBadge status={claim.status} /> · claimed{' '}
                  <Money minor={claim.amountClaimedMinor} />
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      {dialog === 'pay' && (
        <RecordPaymentDialog invoice={data} onClose={() => setDialog(undefined)} />
      )}
      {dialog === 'void' && <VoidDialog invoice={data} onClose={() => setDialog(undefined)} />}
      {dialog === 'issue' && <IssueDialog invoice={data} onClose={() => setDialog(undefined)} />}
      {dialog === 'claim' && <NewClaimDialog invoice={data} onClose={() => setDialog(undefined)} />}
    </>
  );
}
