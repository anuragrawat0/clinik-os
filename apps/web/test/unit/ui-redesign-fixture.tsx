import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/figtree';
import '@/app/globals.css';
import HomePage from '@/app/page';
import { Providers } from '@/components/providers';
import { Calendar, Today } from '@/features/appointments/calendar';
import { Claims } from '@/features/billing/claims';
import { Invoices } from '@/features/billing/invoices';
import { EncounterWorkspace } from '@/features/emr/encounter-workspace';
import { Dashboard } from '@/features/m1/organization';
import { PlatformOrganizations } from '@/features/m1/platform';
import { ClinicShell, PlatformShell } from '@/features/m1/shell';
import { Patients } from '@/features/patients/search';
import { Portal } from '@/features/portal/portal';
import { DoctorRoom } from '@/features/telehealth/doctor-room';

// Paths: / | /admin/organizations | /portal | /o/<slug> | /o/<slug>/<section> |
// /o/<slug>/encounters/<id> | /o/<slug>/appointments/<id>/room
const [, area, slug, section, item] = window.location.pathname.split('/');
const sections: Record<string, ReactNode> = {
  today: <Today />,
  calendar: <Calendar />,
  patients: <Patients />,
  invoices: <Invoices />,
  claims: <Claims />,
  encounters: <EncounterWorkspace id={item} />,
  appointments: <DoctorRoom appointmentId={item} />,
};

createRoot(document.getElementById('root')!).render(
  <Providers>
    {area === 'o' ? (
      <ClinicShell slug={slug}>{section ? sections[section] : <Dashboard />}</ClinicShell>
    ) : area === 'admin' ? (
      <PlatformShell>
        <PlatformOrganizations />
      </PlatformShell>
    ) : area === 'portal' ? (
      <Portal />
    ) : (
      <HomePage />
    )}
  </Providers>,
);
