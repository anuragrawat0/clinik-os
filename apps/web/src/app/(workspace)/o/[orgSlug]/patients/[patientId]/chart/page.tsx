import { PatientChart } from '@/features/emr/patient-chart';

export default async function PatientChartPage({
  params,
}: {
  params: Promise<{ patientId: string }>;
}) {
  const { patientId } = await params;
  return <PatientChart key={patientId} patientId={patientId} />;
}
