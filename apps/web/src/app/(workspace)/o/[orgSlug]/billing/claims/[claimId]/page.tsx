import { ClaimDetail } from '@/features/billing/claims';

export const metadata = { title: 'Insurance claim | Clinik OS' };

export default async function Page({ params }: { params: Promise<{ claimId: string }> }) {
  const { claimId } = await params;
  return <ClaimDetail key={claimId} claimId={claimId} />;
}
