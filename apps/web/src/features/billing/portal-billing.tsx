'use client';
import { when } from '@/features/portal/common';

import { useMutation, useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { Heading, LoadError, Notice, ReadError } from '@/features/m1/ui';
import { apiClient } from '@/lib/api-client/client';
import { inputProblem, isProblem, resourceData } from '@/lib/api-client/problems';
import { useSingleFlightSubmit } from '@/lib/use-single-flight-submit';
import {
  invoiceStatusLabel,
  newIdempotencyKey,
  portalInvoicesKey,
  type PortalInvoice,
} from './billing-data';
import { ClaimStatusBadge, Money } from './billing-ui';

/** Stripe-hosted Checkout, or this app's own success page when payments run against the fake. */
export function safeCheckoutUrl(value: string, origin: string): string | null {
  try {
    const url = new URL(value);
    if (url.username || url.password) return null;
    if (url.protocol === 'https:' && url.hostname === 'checkout.stripe.com') return url.href;
    return url.origin === origin && url.pathname.startsWith('/portal/invoices/') ? url.href : null;
  } catch {
    return null;
  }
}

export const portalInvoicePath = (id: string) => `/portal/invoices/${encodeURIComponent(id)}`;

function PayButton({ invoice }: { invoice: PortalInvoice }) {
  const run = useSingleFlightSubmit();
  // One key per attempt: a double click or retry of the same attempt reuses it (D23, D60).
  const [key, setKey] = useState(newIdempotencyKey);
  const pay = useMutation({
    gcTime: 0,
    mutationFn: async () => {
      const { checkoutUrl } = resourceData(
        await apiClient.POST('/api/v1/portal/invoices/{id}/checkout', {
          params: { path: { id: invoice.id }, header: { 'Idempotency-Key': key } },
          body: { amountMinor: invoice.balanceMinor },
        }),
      );
      const target = safeCheckoutUrl(checkoutUrl, window.location.origin);
      if (!target) throw inputProblem('PAYMENT_PROVIDER_UNAVAILABLE');
      window.location.assign(target);
    },
    onError: (error) => {
      // A changed balance or reused key needs a fresh attempt.
      if (isProblem(error, 'BALANCE_CHANGED') || isProblem(error, 'IDEMPOTENCY_KEY_REUSED'))
        setKey(newIdempotencyKey());
    },
  });
  return (
    <div className="grid gap-2">
      <Button
        type="button"
        disabled={pay.isPending || pay.isSuccess}
        onClick={() => void run(() => pay.mutateAsync())}
      >
        {pay.isPending || pay.isSuccess ? 'Opening secure payment…' : 'Pay'}
      </Button>
      {pay.isError &&
        (isProblem(pay.error, 'IDEMPOTENCY_KEY_REUSED') ? (
          <Notice alert>Your payment request changed. Select Pay again.</Notice>
        ) : (
          <LoadError error={pay.error} />
        ))}
    </div>
  );
}

export function InvoiceCard({ invoice, pay = true }: { invoice: PortalInvoice; pay?: boolean }) {
  return (
    <Card className="grid gap-2" aria-label={`Invoice ${invoice.invoiceNumber}`}>
      <CardTitle>
        {invoice.clinic} · {invoice.invoiceNumber}
      </CardTitle>
      <p className="m-0 text-sm">
        {invoiceStatusLabel[invoice.status]} · Total <Money minor={invoice.totalMinor} /> · Paid{' '}
        <Money minor={invoice.amountPaidMinor} /> · Balance <Money minor={invoice.balanceMinor} />
      </p>
      <ul className="m-0 grid list-none gap-1 p-0 text-sm">
        {invoice.items.map((item, index) => (
          <li key={index}>
            {item.description} × {item.quantity} · <Money minor={item.lineSubtotalMinor} />
          </li>
        ))}
      </ul>
      {invoice.claims.length > 0 && (
        <ul className="m-0 grid list-none gap-1 p-0 text-sm" aria-label="Insurance claims">
          {invoice.claims.map((claim) => (
            <li key={claim.claimNumber}>
              Claim {claim.claimNumber} <ClaimStatusBadge status={claim.status} />
            </li>
          ))}
        </ul>
      )}
      {invoice.payments?.length > 0 && (
        <div>
          <h3 className="my-1 text-sm">Payment history</h3>
          <ul aria-label="Payment history" className="m-0 grid gap-1 pl-4 text-sm">
            {invoice.payments.map((payment, index) => (
              <li key={index}>
                {when(payment.date, invoice.timezone)} · {payment.method} · {payment.status} ·{' '}
                <Money minor={payment.amountMinor} />
              </li>
            ))}
          </ul>
        </div>
      )}
      {pay && invoice.payable && <PayButton invoice={invoice} />}
    </Card>
  );
}

export function PortalInvoices() {
  const invoices = useQuery({
    queryKey: portalInvoicesKey,
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) =>
      resourceData(await apiClient.GET('/api/v1/portal/invoices', { signal })),
  });
  return (
    <main className="mx-auto grid max-w-3xl gap-4 px-4 py-8">
      <a className="text-primary underline underline-offset-4" href="/portal">
        My video visits
      </a>
      <Heading title="My invoices" />
      {invoices.isPending && <LoadingSkeleton label="Loading invoices" rows={3} />}
      {invoices.isError && <ReadError error={invoices.error} />}
      {invoices.data?.length === 0 && <p>You have no invoices to pay.</p>}
      {invoices.data?.map((invoice) => (
        <InvoiceCard key={invoice.id} invoice={invoice} />
      ))}
    </main>
  );
}

const pollMs = 3000;
const pollLimit = 40;

/**
 * Stripe returns here after Checkout. The page only reads: the signed webhook alone marks the
 * invoice paid, so this polls until the status changes or a time limit passes.
 */
export function PortalPaymentReturn({ invoiceId }: { invoiceId: string }) {
  const [polls, setPolls] = useState(0);
  const last = useRef<{ revision: string; view: PortalInvoice } | null>(null);
  const invoice = useQuery<PortalInvoice>({
    queryKey: [...portalInvoicesKey, invoiceId],
    gcTime: 0,
    retry: false,
    refetchInterval: (query) =>
      query.state.data?.status === 'paid' || query.state.error || polls >= pollLimit
        ? false
        : pollMs,
    queryFn: async ({ signal }) => {
      setPolls((value) => value + 1);
      const previous = last.current?.view.id === invoiceId ? last.current : null;
      const result = await apiClient.GET('/api/v1/portal/invoices/{id}', {
        params: { path: { id: invoiceId } },
        headers: previous ? { 'If-None-Match': previous.revision } : {},
        signal,
      });
      if (result.response.status === 304 && previous) return previous.view;
      const view = resourceData(result);
      const revision = result.response.headers.get('X-Invoice-Revision');
      if (revision) last.current = { revision, view };
      return view;
    },
  });
  const data = invoice.data;
  const paid = data?.status === 'paid' || (data !== undefined && data.balanceMinor === 0);
  return (
    <main className="mx-auto grid max-w-3xl gap-4 px-4 py-8">
      <a className="text-primary underline underline-offset-4" href="/portal/invoices">
        My invoices
      </a>
      <Heading title="Payment status" />
      {invoice.isPending && <LoadingSkeleton label="Checking payment" rows={2} />}
      {invoice.isError && <ReadError error={invoice.error} />}
      {data && (
        <>
          <Notice>
            {paid
              ? 'Payment received. Thank you.'
              : polls >= pollLimit
                ? 'We have not received confirmation yet. If you have already paid, do not pay again. Check My invoices later.'
                : 'Waiting for payment confirmation…'}
          </Notice>
          <InvoiceCard invoice={data} pay={false} />
        </>
      )}
    </main>
  );
}
