import { createRoot } from 'react-dom/client';
import { Providers } from '@/components/providers';
import { AppointmentDrawer } from '@/features/appointments/appointment-drawer';
import { ClinicShell } from '@/features/m1/shell';
import { DoctorRoom } from '@/features/telehealth/doctor-room';
import { PortalJoin } from '@/features/telehealth/portal';

const root = document.getElementById('root')!;
const params = window.location.pathname.split('/');
const patient = params[1] === 'portal';
document.title = patient ? 'Join video visit | Clinik OS' : 'Consultation room | Clinik OS';
createRoot(root).render(
  <Providers>
    {patient ? (
      <PortalJoin clinicId={params[2]} sessionId={params[4]} />
    ) : (
      <ClinicShell slug={params[2]}>
        {params[5] === 'cancel-fixture' ? (
          <AppointmentDrawer id={params[4]} doctors={[]} onClose={() => {}} />
        ) : (
          <DoctorRoom appointmentId={params[4]} />
        )}
      </ClinicShell>
    )}
  </Providers>,
);
