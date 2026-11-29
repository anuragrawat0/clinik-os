import { PatientProfile } from '@/features/patients/profile';

export default async function PatientPage({ params }: { params: Promise<{ patientId: string }> }) {
  const { patientId } = await params;
  return <PatientProfile key={patientId} patientId={patientId} />;
}
