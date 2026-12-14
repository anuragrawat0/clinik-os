import { DoctorRoom } from '@/features/telehealth/doctor-room';

export const metadata = { title: 'Consultation room | Clinik OS' };

export default async function Page({ params }: { params: Promise<{ appointmentId: string }> }) {
  const { appointmentId } = await params;
  return <DoctorRoom key={appointmentId} appointmentId={appointmentId} />;
}
