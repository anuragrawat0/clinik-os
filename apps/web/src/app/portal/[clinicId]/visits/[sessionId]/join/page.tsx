import { PortalJoin } from '@/features/telehealth/portal';

export const metadata = { title: 'Join video visit | Clinik OS' };

export default async function Page({
  params,
}: {
  params: Promise<{ clinicId: string; sessionId: string }>;
}) {
  const { clinicId, sessionId } = await params;
  return <PortalJoin key={sessionId} clinicId={clinicId} sessionId={sessionId} />;
}
