'use client';

import { useMutation } from '@tanstack/react-query';
import { useState, type RefObject } from 'react';
import { useHydrated } from '@/components/auth/use-hydrated';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { FormField } from '@/components/ui/form-field';
import { Select } from '@/components/ui/select';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { branchDate, clockFormatter } from '@/features/doctors/availability-time';
import { useClinic } from '@/features/m1/shell';
import { LoadError, ReadError } from '@/features/m1/ui';
import { apiClient } from '@/lib/api-client/client';
import { isProblem, resourceData } from '@/lib/api-client/problems';
import { useSingleFlightSubmit } from '@/lib/use-single-flight-submit';
import {
  type Appointment,
  type CancellationCode,
  type Doctor,
  type SimpleAction,
  actionLabels,
  actionNames,
  appointmentActions,
  displayDay,
  performAction,
  seriesPath,
  useAppointment,
  useRefreshAppointments,
} from './appointment-data';
import { AppointmentStatusBadge } from './appointment-ui';
import { initialSlotSelection, SlotPicker, useSlotsForSelection } from './slot-picker';
import { VisitAction } from './visit-action';

const cancellationOptions: Record<CancellationCode, string> = {
  patient_request: 'Patient request',
  clinic_request: 'Clinic request',
  doctor_unavailable: 'Doctor unavailable',
  other: 'Other',
};

type DrawerAction =
  | { type: 'simple'; action: SimpleAction }
  | { type: 'cancel'; reasonCode: CancellationCode }
  | { type: 'cancelSeries'; reasonCode: CancellationCode }
  | {
      type: 'reschedule';
      startsAt: string;
      visitMode: NonNullable<Appointment['visitMode']>;
      version: number;
    };

async function updateAppointment(orgId: string, appointment: Appointment, action: DrawerAction) {
  const params = { path: { orgId, id: appointment.id } };
  if (action.type === 'simple') return performAction(orgId, appointment.id, action.action);
  if (action.type === 'cancel')
    return resourceData(
      await apiClient.POST('/api/v1/orgs/{orgId}/appointments/{id}/cancel', {
        params,
        body: { reasonCode: action.reasonCode },
      }),
    );
  if (action.type === 'cancelSeries')
    return resourceData(
      await apiClient.POST(`${seriesPath}/{id}/cancel`, {
        params: { path: { orgId, id: appointment.seriesId! }, query: { scope: 'future' } },
        body: { reasonCode: action.reasonCode },
      }),
    );
  return resourceData(
    await apiClient.POST('/api/v1/orgs/{orgId}/appointments/{id}/reschedule', {
      params: { ...params, header: { 'If-Match': String(action.version) } },
      body: { startsAt: action.startsAt, visitMode: action.visitMode },
    }),
  );
}

function RescheduleForm({
  appointment,
  orgId,
  busy,
  error,
  onSubmit,
}: {
  appointment: Appointment;
  orgId: string;
  busy: boolean;
  error: unknown;
  onSubmit: (action: DrawerAction) => void;
}) {
  const [selection, setSelection] = useState(() =>
    initialSlotSelection(
      appointment.timezone,
      appointment.startsAt,
      appointment.visitMode ?? 'in_person',
    ),
  );
  const slots = useSlotsForSelection(
    orgId,
    appointment.branchId,
    appointment.doctorId,
    appointment.timezone,
    selection,
  );
  const hydrated = useHydrated();
  const startsAt = selection.startsAt;
  const isAvailable =
    !!startsAt &&
    !!slots.data?.items.some((slot) => Date.parse(slot.startsAt) === Date.parse(startsAt));
  return (
    <form
      className="grid gap-3"
      method="post"
      aria-label="Reschedule appointment"
      onSubmit={(event) => {
        event.preventDefault();
        if (hydrated && isAvailable && appointment.version !== null)
          onSubmit({
            type: 'reschedule',
            startsAt,
            visitMode: selection.mode,
            version: appointment.version,
          });
      }}
    >
      <fieldset disabled={busy} className="grid min-w-0 gap-3 border-0 p-0">
        <SlotPicker
          selection={selection}
          onChange={setSelection}
          slots={slots}
          timezone={appointment.timezone}
          doctorId={appointment.doctorId}
        />
        <Button type="submit" className="justify-self-start" disabled={!hydrated || !isAvailable}>
          Save new time
        </Button>
      </fieldset>
      {error != null && <LoadError error={error} />}
    </form>
  );
}

function ActionPanel({
  appointment,
  orgId,
  own,
  onClose,
}: {
  appointment: Appointment;
  orgId: string;
  own: boolean;
  onClose: () => void;
}) {
  const { roles } = useClinic();
  const authorized = appointmentActions(appointment, roles, own);
  const [panel, setPanel] = useState<'cancel' | 'reschedule' | 'cancelSeries'>();
  const refresh = useRefreshAppointments(orgId);
  const run = useSingleFlightSubmit();
  const hydrated = useHydrated();
  const change = useMutation({
    mutationFn: (action: DrawerAction) => updateAppointment(orgId, appointment, action),
    onSuccess: async (_, action) => {
      await refresh();
      if (action.type === 'cancelSeries') onClose();
      else setPanel(undefined);
    },
    onError: async (error) => {
      if (
        isProblem(error, 'SLOT_TAKEN') ||
        isProblem(error, 'VERSION_CONFLICT') ||
        isProblem(error, 'INVALID_TRANSITION')
      )
        await refresh();
    },
  });
  const submit = (action: DrawerAction) => {
    if (hydrated) void run(() => change.mutateAsync(action));
  };
  const openPanel = (next: typeof panel) => {
    change.reset();
    setPanel(next === panel ? undefined : next);
  };
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <VisitAction appointment={appointment} own={own} />
        {actionNames
          .filter((value) => authorized[value])
          .map((value) => (
            <Button
              key={value}
              type="button"
              tone="quiet"
              disabled={!hydrated || change.isPending}
              onClick={() => {
                setPanel(undefined);
                submit({ type: 'simple', action: value });
              }}
            >
              {actionLabels[value]}
            </Button>
          ))}
        {authorized.reschedule && (
          <Button
            type="button"
            tone="quiet"
            disabled={change.isPending}
            aria-expanded={panel === 'reschedule'}
            onClick={() => openPanel('reschedule')}
          >
            Reschedule
          </Button>
        )}
        {authorized.cancel && (
          <Button
            type="button"
            tone="quiet"
            disabled={change.isPending}
            aria-expanded={panel === 'cancel'}
            onClick={() => openPanel('cancel')}
          >
            Cancel appointment
          </Button>
        )}
        {authorized.cancelSeries && (
          <Button
            type="button"
            tone="quiet"
            disabled={change.isPending}
            aria-expanded={panel === 'cancelSeries'}
            onClick={() => openPanel('cancelSeries')}
          >
            Cancel future series appointments
          </Button>
        )}
      </div>
      {panel === 'reschedule' && authorized.reschedule ? (
        <RescheduleForm
          key={appointment.version}
          appointment={appointment}
          orgId={orgId}
          onSubmit={submit}
          busy={change.isPending}
          error={change.error}
        />
      ) : (
        change.isError && <LoadError error={change.error} />
      )}
      {(panel === 'cancel' || panel === 'cancelSeries') && authorized[panel] && (
        <form
          className="grid gap-3"
          method="post"
          aria-label="Cancel appointment"
          onSubmit={(event) => {
            event.preventDefault();
            const value = new FormData(event.currentTarget).get('reasonCode');
            const reasonCode = (Object.keys(cancellationOptions) as CancellationCode[]).find(
              (code) => code === value,
            );
            if (reasonCode) submit({ type: panel, reasonCode });
          }}
        >
          <FormField label="Cancellation reason">
            {(props) => (
              <Select
                {...props}
                name="reasonCode"
                defaultValue=""
                required
                disabled={change.isPending}
              >
                <option value="">Choose a reason</option>
                {Object.entries(cancellationOptions).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
          <Button
            type="submit"
            tone="destructive"
            className="justify-self-start"
            disabled={!hydrated || change.isPending}
          >
            {panel === 'cancelSeries' ? 'Cancel future appointments' : 'Cancel this appointment'}
          </Button>
        </form>
      )}
    </>
  );
}

export function AppointmentDrawer({
  id,
  doctors,
  onClose,
  returnFocus,
  readOnly = false,
}: {
  id: string;
  doctors: Doctor[];
  onClose: () => void;
  returnFocus?: RefObject<HTMLElement | null>;
  readOnly?: boolean;
}) {
  const { membership, user } = useClinic();
  const orgId = membership.organizationId;
  const query = useAppointment(orgId, id);
  const appointment = query.data;
  const clock = appointment && clockFormatter(appointment.timezone);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        className="inset-y-0 right-0 left-auto max-h-dvh w-full max-w-md translate-x-0 translate-y-0 content-start gap-[18px] rounded-none sm:rounded-l-xl"
        onCloseAutoFocus={(event) => {
          if (returnFocus?.current?.isConnected) {
            event.preventDefault();
            returnFocus.current.focus();
          }
        }}
      >
        <div className="flex items-center justify-between gap-3">
          <DialogTitle className="text-sm font-semibold text-muted-foreground">
            Appointment
          </DialogTitle>
          <Button type="button" tone="quiet" onClick={onClose}>
            Close
          </Button>
        </div>
        {query.isPending && <LoadingSkeleton label="Loading appointment" />}
        {query.isError && <ReadError error={query.error} />}
        {appointment && clock && (
          <>
            <div className="flex items-start justify-between gap-3">
              <strong className="min-w-0 text-[1.375rem] leading-tight font-semibold wrap-anywhere">
                {appointment.patientName}
              </strong>
              <AppointmentStatusBadge status={appointment.status} mode={appointment.visitMode} />
            </div>
            <div className="grid gap-0.5 rounded-lg bg-panel p-4">
              <strong className="text-lg leading-7 font-semibold">
                {clock(new Date(appointment.startsAt))} to {clock(new Date(appointment.endsAt))}
              </strong>
              <span className="text-muted-foreground">
                {displayDay(branchDate(new Date(appointment.startsAt), appointment.timezone))},{' '}
                {appointment.timezone}
              </span>
            </div>
            <dl className="m-0 grid grid-cols-[84px_minmax(0,1fr)] gap-x-3.5 gap-y-2.5 wrap-anywhere [&_dd]:m-0 [&_dt]:text-subtle-foreground">
              <dt>Doctor</dt>
              <dd>{appointment.doctorName}</dd>
              <dt>Branch</dt>
              <dd>{appointment.branchName}</dd>
              {appointment.reason && (
                <>
                  <dt>Reason</dt>
                  <dd className="whitespace-pre-wrap">{appointment.reason}</dd>
                </>
              )}
            </dl>
            {!readOnly && (
              <ActionPanel
                appointment={appointment}
                orgId={orgId}
                own={doctors.some(
                  (doctor) => doctor.id === appointment.doctorId && doctor.userId === user.id,
                )}
                onClose={onClose}
              />
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
