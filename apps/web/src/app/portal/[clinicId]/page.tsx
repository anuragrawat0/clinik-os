import { ClinicHome } from '@/features/portal/clinic-home';
export default async function Page({ params }: { params: Promise<{ clinicId: string }> }) {
  return <ClinicHome slug={(await params).clinicId} />;
}
