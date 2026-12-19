import { InvoiceDetail } from '@/features/billing/invoices';

export const metadata = { title: 'Invoice | Clinik OS' };

export default async function Page({ params }: { params: Promise<{ invoiceId: string }> }) {
  const { invoiceId } = await params;
  return <InvoiceDetail key={invoiceId} invoiceId={invoiceId} />;
}
