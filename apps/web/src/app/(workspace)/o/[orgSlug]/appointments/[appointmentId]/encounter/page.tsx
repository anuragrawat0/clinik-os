import { EncounterWorkspace } from '@/features/emr/encounter-workspace';

export default async function AppointmentEncounterPage({
  params,
}: {
  params: Promise<{ appointmentId: string }>;
}) {
  const { appointmentId } = await params;
  return <EncounterWorkspace key={appointmentId} id={appointmentId} fromAppointment />;
}
