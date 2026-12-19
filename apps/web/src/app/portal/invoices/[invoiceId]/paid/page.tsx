import { PortalPaymentReturn } from '@/features/billing/portal-billing';

export const metadata = { title: 'Payment status | Clinik OS' };

export default async function Page({ params }: { params: Promise<{ invoiceId: string }> }) {
  const { invoiceId } = await params;
  return <PortalPaymentReturn key={invoiceId} invoiceId={invoiceId} />;
}
