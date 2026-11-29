import { DoctorProfile } from '@/features/doctors/profile';

export default async function DoctorPage({ params }: { params: Promise<{ doctorId: string }> }) {
  const { doctorId } = await params;
  return <DoctorProfile key={doctorId} doctorId={doctorId} />;
}
