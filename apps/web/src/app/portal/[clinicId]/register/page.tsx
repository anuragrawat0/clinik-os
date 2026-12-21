import { Register } from '@/features/portal/register';
export default async function Page({ params }: { params: Promise<{ clinicId: string }> }) {
  return <Register slug={(await params).clinicId} />;
}
