import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/figtree';
import '@/app/globals.css';
import { Providers } from '@/components/providers';
import { EncounterWorkspace } from '@/features/emr/encounter-workspace';
import { PatientChart } from '@/features/emr/patient-chart';
import { ClinicShell } from '@/features/m1/shell';
import { DoctorRoom } from '@/features/telehealth/doctor-room';

// Paths: /o/<slug>/patients/<id>/chart | /o/<slug>/encounters/<id> | /o/<slug>/appointments/<id>/room
const [, , slug, section, item] = window.location.pathname.split('/');
const sections: Record<string, ReactNode> = {
  patients: <PatientChart patientId={item} />,
  encounters: <EncounterWorkspace id={item} />,
  appointments: <DoctorRoom appointmentId={item} />,
};

createRoot(document.getElementById('root')!).render(
  <Providers>
    <ClinicShell slug={slug}>{sections[section]}</ClinicShell>
  </Providers>,
);
