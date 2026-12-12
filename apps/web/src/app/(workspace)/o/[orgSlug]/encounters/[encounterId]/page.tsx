import { EncounterWorkspace } from '@/features/emr/encounter-workspace';

export default async function EncounterPage({
  params,
}: {
  params: Promise<{ encounterId: string }>;
}) {
  const { encounterId } = await params;
  return <EncounterWorkspace key={encounterId} id={encounterId} />;
}
