import { createRoot } from 'react-dom/client';
import '@fontsource-variable/figtree';
import '@/app/globals.css';
import HomePage from '@/app/page';
import { Providers } from '@/components/providers';
import { Today } from '@/features/appointments/calendar';
import { Dashboard } from '@/features/m1/organization';
import { PlatformOrganizations } from '@/features/m1/platform';
import { ClinicShell, PlatformShell } from '@/features/m1/shell';

// Paths: / | /admin/organizations | /o/<slug> | /o/<slug>/today
const [, area, slug, section] = window.location.pathname.split('/');

createRoot(document.getElementById('root')!).render(
  <Providers>
    {area === 'o' ? (
      <ClinicShell slug={slug}>{section === 'today' ? <Today /> : <Dashboard />}</ClinicShell>
    ) : area === 'admin' ? (
      <PlatformShell>
        <PlatformOrganizations />
      </PlatformShell>
    ) : (
      <HomePage />
    )}
  </Providers>,
);
