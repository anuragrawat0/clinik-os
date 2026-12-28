import { useEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/figtree';
import '@/app/globals.css';
import { Account } from '@/components/auth/account';
import { Providers } from '@/components/providers';
import { Calendar, Today } from '@/features/appointments/calendar';
import { Claims } from '@/features/billing/claims';
import { Invoices } from '@/features/billing/invoices';
import { PortalInvoices, PortalPaymentReturn } from '@/features/billing/portal-billing';
import { ServiceCodes } from '@/features/billing/service-codes';
import { Doctors } from '@/features/doctors/list';
import { DoctorProfile } from '@/features/doctors/profile';
import { TestResults } from '@/features/emr/lab-results';
import { PatientChart } from '@/features/emr/patient-chart';
import { AuditLog } from '@/features/m1/audit';
import { Members } from '@/features/m1/members';
import { Dashboard } from '@/features/m1/organization';
import { ClinicShell } from '@/features/m1/shell';
import { PatientProfile } from '@/features/patients/profile';
import { Patients } from '@/features/patients/search';
import { VerificationQueue } from '@/features/patients/verification-queue';
import { Portal } from '@/features/portal/portal';
import { PortalJoin, PortalVisits } from '@/features/telehealth/portal';

/**
 * Paths: /o/<slug>/<section>/<id>, /portal, /portal/<page> and /account. `visit(path)` moves on
 * without a page load and without new keys, so only the screens themselves keep rows apart.
 */
function App() {
  const [, render] = useState(0);
  useEffect(() => {
    Object.assign(window, {
      visit(path: string) {
        history.pushState(null, '', path);
        render((count) => count + 1);
      },
    });
  }, []);
  const [, area, slug = '', section = '', item = ''] = window.location.pathname.split('/');
  const orgId = slug === 'fern' ? 'b' : 'a';
  const sections: Record<string, ReactNode> = {
    '': <Dashboard />,
    today: <Today />,
    calendar: <Calendar />,
    invoices: <Invoices />,
    claims: <Claims />,
    services: <ServiceCodes />,
    doctors: item ? <DoctorProfile doctorId={item} /> : <Doctors />,
    members: <Members />,
    audit: <AuditLog />,
    patients: item ? <PatientProfile patientId={item} /> : <Patients />,
    queue: <VerificationQueue />,
    chart: <PatientChart patientId={item} />,
    'lab-form': (
      <TestResults
        orgId={orgId}
        id="visit"
        orderId="order"
        testId="test"
        results={[]}
        pending
        writable
        timezone="Asia/Kolkata"
        reload={async () => undefined}
      />
    ),
  };
  const portal: Record<string, ReactNode> = {
    '': <Portal />,
    'video-visits': <PortalVisits />,
    invoices: section ? <PortalPaymentReturn invoiceId={section} /> : <PortalInvoices />,
    join: <PortalJoin clinicId="a" sessionId="session" />,
  };
  if (area === 'o') return <ClinicShell slug={slug}>{sections[section]}</ClinicShell>;
  return area === 'portal' ? portal[slug] : area === 'account' ? <Account /> : <p>Elsewhere</p>;
}

createRoot(document.getElementById('root')!).render(
  <Providers>
    <App />
  </Providers>,
);
