'use client';
import { BackToPortal, linkStyle, PortalHeader, portalMain, when } from '@/features/portal/common';

import { useMutation, useMutationState, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { LoadError, Notice, ReadError } from '@/features/m1/ui';
import { apiClient } from '@/lib/api-client/client';
import { inputProblem, isProblem, resourceData } from '@/lib/api-client/problems';
import { useSingleFlightSubmit } from '@/lib/use-single-flight-submit';
import { newIdempotencyKey, portalInvoicesKey, type PortalInvoice } from './billing-data';
import { ClaimStatusBadge, InvoiceStatusBadge, Money } from './billing-ui';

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

const payKey = ['portal', 'pay'] as const;

/** From selecting Pay until the browser leaves for the payment page, or the attempt fails. */
function usePaying() {
  return useMutationState({
    filters: { mutationKey: payKey },
    select: ({ state }) => state.status === 'pending' || state.status === 'success',
  }).includes(true);
}

function PayButton({ invoice }: { invoice: PortalInvoice }) {
  const run = useSingleFlightSubmit();
  // One key per attempt: a double click or retry of the same attempt reuses it (D23, D60).
  const [key, setKey] = useState(newIdempotencyKey);
  const pay = useMutation({
    mutationKey: payKey,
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
  const { reset } = pay;
  useEffect(() => {
    // The browser can bring this page back as it was left, after the person returns from Stripe.
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) reset();
    };
    window.addEventListener('pageshow', restored);
    return () => window.removeEventListener('pageshow', restored);
  }, [reset]);
  return (
    <div className="grid gap-2 max-sm:w-full sm:justify-items-end">
      <Button
        className="min-h-12 rounded-lg px-7 text-base"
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

function BillRow({ label, minor, minus }: { label: string; minor: number; minus?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt>{label}</dt>
      <dd className="m-0 shrink-0">
        {/* Screen readers often skip a minus sign, so the word is there for them. */}
        {minus && (
          <>
            <span aria-hidden>−</span>
            <span className="sr-only">minus </span>
          </>
        )}
        <Money minor={minor} />
      </dd>
    </div>
  );
}

/** Every amount is the stored one. Nothing is added up here. */
function BillTotals({ invoice }: { invoice: PortalInvoice }) {
  return (
    <dl className="m-0 grid gap-1 border-t border-border pt-3.5 text-sm text-muted-foreground">
      {invoice.discountMinor > 0 && (
        <>
          <BillRow label="Subtotal" minor={invoice.subtotalMinor} />
          <BillRow label="Discount" minor={invoice.discountMinor} minus />
        </>
      )}
      <BillRow label="Total" minor={invoice.totalMinor} />
      <BillRow label="Paid" minor={invoice.amountPaidMinor} />
    </dl>
  );
}

export function InvoiceCard({ invoice, pay = true }: { invoice: PortalInvoice; pay?: boolean }) {
  return (
    <Card className="grid gap-3.5 p-[18px]" aria-label={`Invoice ${invoice.invoiceNumber}`}>
      <div className="flex items-start justify-between gap-2.5">
        <CardTitle className="text-base leading-6">
          {invoice.clinic} · {invoice.invoiceNumber}
        </CardTitle>
        <InvoiceStatusBadge status={invoice.status} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p>
          {invoice.status === 'paid' ? (
            <strong className="text-lg leading-7">Paid in full</strong>
          ) : (
            <>
              <span className="text-muted-foreground">Amount due </span>
              <strong className="block text-[1.375rem] leading-7">
                <Money minor={invoice.balanceMinor} />
              </strong>
            </>
          )}
        </p>
        {pay && invoice.payable && <PayButton invoice={invoice} />}
      </div>
      <ul className="grid gap-1.5 border-t border-border pt-3.5">
        {invoice.items.map((item, index) => (
          <li key={index} className="flex items-baseline justify-between gap-4">
            <span className="min-w-0">
              {item.description} × {item.quantity}
            </span>
            <span className="shrink-0">
              <Money minor={item.lineSubtotalMinor} />
            </span>
          </li>
        ))}
      </ul>
      <BillTotals invoice={invoice} />
      {invoice.claims.length > 0 && (
        <ul className="grid gap-2" aria-label="Insurance claims">
          {invoice.claims.map((claim) => (
            <li
              key={claim.claimNumber}
              className="flex flex-wrap items-center justify-between gap-2"
            >
              <span>Claim {claim.claimNumber}</span> <ClaimStatusBadge status={claim.status} />
            </li>
          ))}
        </ul>
      )}
      {invoice.payments?.length > 0 && (
        <div className="grid gap-1.5 rounded-lg bg-panel p-3.5">
          <h3>Payment history</h3>
          <ul aria-label="Payment history" className="grid gap-1 text-sm">
            {invoice.payments.map((payment, index) => (
              <li key={index}>
                {when(payment.date, invoice.timezone)} · {payment.method} · {payment.status} ·{' '}
                <Money minor={payment.amountMinor} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

export function PortalInvoices() {
  const paying = usePaying();
  const invoices = useQuery({
    queryKey: portalInvoicesKey,
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) =>
      resourceData(await apiClient.GET('/api/v1/portal/invoices', { signal })),
  });
  return (
    <>
      <PortalHeader title="My invoices" />
      <main className={portalMain}>
        {!paying && <BackToPortal />}
        {invoices.isPending && <LoadingSkeleton label="Loading invoices" rows={3} />}
        {invoices.isError && <ReadError error={invoices.error} />}
        {invoices.data?.length === 0 && (
          <p className="text-muted-foreground">You have no invoices to pay.</p>
        )}
        {invoices.data?.map((invoice) => (
          <InvoiceCard key={invoice.id} invoice={invoice} />
        ))}
      </main>
    </>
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
  // Until the payment is confirmed or the page gives up, nothing here leads away from it.
  const waiting = invoice.isPending || (!paid && !invoice.isError && polls < pollLimit);
  return (
    <>
      <PortalHeader title="Payment status" />
      <main className={portalMain}>
        {!waiting && (
          <>
            <BackToPortal />
            <a className={linkStyle} href="/portal/invoices">
              My invoices
            </a>
          </>
        )}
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
    </>
  );
}
