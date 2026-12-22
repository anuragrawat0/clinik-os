import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { Account } from '@/components/auth/account';
import { AuthForm } from '@/components/auth/auth-form';
import { Button } from '@/components/ui/button';
import { Combobox } from '@/components/ui/combobox';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Calendar, Today } from '@/features/appointments/calendar';
import { Doctors } from '@/features/doctors/list';
import { DoctorProfile } from '@/features/doctors/profile';
import { EncounterWorkspace } from '@/features/emr/encounter-workspace';
import { ReceptionLabStatus } from '@/features/emr/lab-workspace';
import { PatientChart } from '@/features/emr/patient-chart';
import { Branches } from '@/features/m1/branches';
import { ClinicShell } from '@/features/m1/shell';
import { Confirm, FormDialog } from '@/features/m1/ui';
import { PatientProfile } from '@/features/patients/profile';
import { RegisterPatient } from '@/features/patients/registration';
import { Patients } from '@/features/patients/search';
import { VerificationQueue } from '@/features/patients/verification-queue';
import { ClinicHome } from '@/features/portal/clinic-home';
import { OrganizationSettings, RegistrationLink } from '@/features/m1/organization';
import { Register } from '@/features/portal/register';
import { getQueryClient } from '@/lib/query-client';

const options = [
  { value: 'A', label: 'Branch A' },
  { value: 'B', label: 'Branch B' },
  { value: 'C', label: 'Branch C' },
];
const action = async () => {
  await fetch('/fixture/form-dialog', { method: 'POST' });
};

function Fixture() {
  const [dialog, setDialog] = useState('');
  const [branch, setBranch] = useState('');
  const onClose = () => setDialog('');

  return (
    <>
      <Button type="button" onClick={() => setDialog('edit')}>
        Edit branch
      </Button>
      <Button type="button" onClick={() => setDialog('remove')}>
        Remove member
      </Button>
      {dialog === 'edit' && (
        <FormDialog title="Edit branch" submit="Save" onClose={onClose} action={action}>
          <FormField label="Name" error="Enter a branch name.">
            {(props) => <Input {...props} name="name" required />}
          </FormField>
        </FormDialog>
      )}
      {dialog === 'remove' && (
        <Confirm
          title="Remove member"
          message="This ends their session."
          submit="Remove"
          onClose={onClose}
          action={action}
        />
      )}
      <FormField label="Assigned branch">
        {(props) => (
          <Combobox
            {...props}
            value={branch}
            onValueChange={setBranch}
            name="branch"
            options={options}
            placeholder="Choose branch"
            searchLabel="Search branches"
          />
        )}
      </FormField>
    </>
  );
}

function RegistryFixture() {
  const path = window.location.pathname.split('/').slice(3);
  const [section, detail, view] = path;
  let screen;
  if (section === 'doctors') screen = detail ? <DoctorProfile doctorId={detail} /> : <Doctors />;
  else if (section === 'calendar') screen = <Calendar />;
  else if (section === 'today') screen = <Today />;
  else if (section === 'encounters' && detail) screen = <EncounterWorkspace id={detail} />;
  else if (section === 'appointments' && detail && view === 'encounter')
    screen = <EncounterWorkspace id={detail} fromAppointment />;
  else if (section === 'appointments' && detail && view === 'lab-status')
    screen = <ReceptionLabStatus id={detail} />;
  else if (section === 'patients' && detail && view === 'chart')
    screen = <PatientChart patientId={detail} />;
  else if (section === 'settings' && detail === 'branches') screen = <Branches />;
  else if (section === 'settings' && !detail) screen = <OrganizationSettings />;
  else if (detail === 'new') screen = <RegisterPatient />;
  else if (detail === 'verification-queue') screen = <VerificationQueue />;
  else screen = detail ? <PatientProfile patientId={detail} /> : <Patients />;
  return <ClinicShell slug="test-clinic">{screen}</ClinicShell>;
}

const root = document.getElementById('root');
if (!root) throw new Error('The browser fixture requires a root element.');

const queryClient = getQueryClient();
document.addEventListener('fixture:cancel-queries', () => void queryClient.cancelQueries());
queryClient.setQueryData(['fixture', 'patient'], 'synthetic');
queryClient.getQueryCache().subscribe(() => {
  root.dataset.hasPatientCache = String(
    queryClient.getQueryData(['fixture', 'patient']) !== undefined,
  );
});

const path = window.location.pathname;
createRoot(root).render(
  <QueryClientProvider client={queryClient}>
    {path === '/' ? (
      <Fixture />
    ) : path === '/app' ? (
      <Account />
    ) : path === '/login' ? (
      <AuthForm mode="login" />
    ) : path === '/portal/test-clinic' ? (
      <ClinicHome slug="test-clinic" />
    ) : path === '/registration-card' ? (
      <RegistrationLink slug="test-clinic" />
    ) : path === '/portal/test-clinic/register' ? (
      <Register slug="test-clinic" />
    ) : (
      <RegistryFixture />
    )}
  </QueryClientProvider>,
);
