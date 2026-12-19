import { createRoot } from 'react-dom/client';
import { Providers } from '@/components/providers';
import { ClaimDetail } from '@/features/billing/claims';
import { InvoiceBuilder, InvoiceDetail } from '@/features/billing/invoices';
import { PortalInvoices, PortalPaymentReturn } from '@/features/billing/portal-billing';
import { Dashboard } from '@/features/m1/organization';
import { ClinicShell } from '@/features/m1/shell';

// Paths: /o/<slug>/billing/invoices/new | /o/<slug>/billing/invoices/<id>
//        /o/<slug>/billing/claims/<id>   | /o/<slug>
//        /portal/invoices                 | /portal/invoices/<id>/paid
const root = document.getElementById('root')!;
const params = window.location.pathname.split('/');
const staticTitles: Record<string, string> = {
  new: 'New invoice | Clinik OS',
  invoices: 'Invoice | Clinik OS',
  claims: 'Insurance claim | Clinik OS',
  portal: 'My invoices | Clinik OS',
};

function staff() {
  if (params[3] !== 'billing') return <Dashboard />;
  if (params[4] === 'claims') return <ClaimDetail claimId={params[5]} />;
  return params[5] === 'new' ? <InvoiceBuilder /> : <InvoiceDetail invoiceId={params[5]} />;
}

document.title =
  params[1] === 'portal'
    ? params[4] === 'paid'
      ? 'Payment status | Clinik OS'
      : staticTitles.portal
    : params[5] === 'new'
      ? staticTitles.new
      : (staticTitles[params[4]] ?? 'Clinik OS');

createRoot(root).render(
  <Providers>
    {params[1] === 'portal' ? (
      params[4] === 'paid' ? (
        <PortalPaymentReturn invoiceId={params[3]} />
      ) : (
        <PortalInvoices />
      )
    ) : (
      <ClinicShell slug={params[2]}>{staff()}</ClinicShell>
    )}
  </Providers>,
);
