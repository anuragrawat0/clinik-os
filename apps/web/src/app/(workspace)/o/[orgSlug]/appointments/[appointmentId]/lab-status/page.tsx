import { ReceptionLabStatus } from '@/features/emr/lab-workspace';

export default async function AppointmentLabStatusPage({
  params,
}: {
  params: Promise<{ appointmentId: string }>;
}) {
  const { appointmentId } = await params;
  return <ReceptionLabStatus id={appointmentId} />;
}
