'use client';

import { useMutation } from '@tanstack/react-query';
import { useId, useState, type RefObject } from 'react';
import { useHydrated } from '@/components/auth/use-hydrated';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { FormField } from '@/components/ui/form-field';
import { controlClass, Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { branchDate, clockFormatter } from '@/features/doctors/availability-time';
import { clinicPath, useClinic } from '@/features/m1/shell';
import { LoadError } from '@/features/m1/ui';
import { PatientSearch, patientName } from '@/features/patients/search';
import type { Patient } from '@/features/patients/patient-data';
import { isProblem, seriesConflicts } from '@/lib/api-client/problems';
import { useSingleFlightSubmit } from '@/lib/use-single-flight-submit';
import {
  bookAppointment,
  displayDay,
  mayAct,
  type Booking,
  type Doctor,
  type SeriesBooking,
  useRefreshAppointments,
} from './appointment-data';
import { initialSlotSelection, SlotPicker, useSlotsForSelection } from './slot-picker';

const conflictLabels: Readonly<Record<string, string>> = {
  slot_taken: 'Time already booked',
  patient_busy: 'Patient already booked',
  outside_availability: 'Outside availability',
};

export function BookingDialog({
  branch,
  doctors,
  date,
  onClose,
  returnFocus,
}: {
  branch: { id: string; timezone: string };
  doctors: Doctor[];
  date: string;
  onClose: () => void;
  returnFocus?: RefObject<HTMLElement | null>;
}) {
  const { membership, user, roles } = useClinic();
  const orgId = membership.organizationId;
  const clinic = clinicPath(membership.organizationSlug);
  const [key] = useState(() => crypto.getRandomValues(new Uint32Array(4)).join('-'));
  const [doctorId, setDoctorId] = useState(doctors.length === 1 ? doctors[0].id : '');
  const [patient, setPatient] = useState<Patient>();
  const [selection, setSelection] = useState(() => ({
    ...initialSlotSelection(branch.timezone),
    date,
  }));
  const [repeat, setRepeat] = useState<SeriesBooking['frequency'] | ''>('');
  const [occurrences, setOccurrences] = useState(4);
  const runSubmit = useSingleFlightSubmit();
  const refresh = useRefreshAppointments(orgId);
  const hydrated = useHydrated();
  const slots = useSlotsForSelection(orgId, branch.id, doctorId, branch.timezone, selection);
  const selectedDoctor = doctors.find(({ id }) => id === doctorId);
  const seriesAllowed = mayAct(
    roles,
    'appointment.series.manage',
    branch.id,
    selectedDoctor?.userId === user.id,
  );
  const bookingAllowed = mayAct(
    roles,
    'appointment.manage',
    branch.id,
    selectedDoctor?.userId === user.id,
  );
  const save = useMutation({
    gcTime: 0,
    mutationFn: (body: Booking | SeriesBooking) => bookAppointment(orgId, key, body),
    onSuccess: async () => {
      await refresh();
      onClose();
    },
    onError: async (error) => {
      if (isProblem(error, 'SLOT_TAKEN')) {
        setSelection((value) => ({ ...value, startsAt: '' }));
        await slots.refetch();
      }
    },
  });
  const conflicts = seriesConflicts(save.error);
  const clock = clockFormatter(branch.timezone);
  const submitHelp = useId();
  let disabledReason: string | undefined;
  if (save.isPending) disabledReason = 'Saving appointment';
  else if (!patient) disabledReason = 'Select a patient';
  else if (!doctorId) disabledReason = 'Select a doctor';
  else if (!selection.startsAt) disabledReason = 'Select a time';
  else if (repeat ? !seriesAllowed : !bookingAllowed)
    disabledReason = 'Booking is unavailable for this doctor';
  else if (!hydrated) disabledReason = 'Loading booking form';
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !save.isPending) onClose();
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        className="max-w-2xl"
        onCloseAutoFocus={(event) => {
          if (returnFocus?.current?.isConnected) {
            event.preventDefault();
            returnFocus.current.focus();
          }
        }}
      >
        <DialogTitle>Book appointment</DialogTitle>
        <p className="text-muted-foreground">{branch.timezone}</p>
        {patient ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2">
            <span>
              {patientName(patient)} · {patient.mrn}
            </span>
            <Button
              type="button"
              tone="quiet"
              disabled={save.isPending}
              onClick={() => setPatient(undefined)}
            >
              Change patient
            </Button>
          </div>
        ) : (
          <PatientSearch
            orgId={orgId}
            clinic={clinic}
            picker={{ excludedId: '', selectedId: undefined, onSelect: setPatient }}
            disabled={save.isPending}
          />
        )}
        <form
          className="grid gap-4"
          method="post"
          aria-label="Book appointment"
          aria-busy={save.isPending}
          onSubmit={(event) => {
            event.preventDefault();
            if (!patient || !selection.startsAt || !doctorId || !hydrated) return;
            const reason = String(new FormData(event.currentTarget).get('reason') ?? '').trim();
            const parties = {
              patientId: patient.id,
              doctorId,
              branchId: branch.id,
              visitMode: selection.mode,
              ...(reason ? { reason } : {}),
            };
            const input = repeat
              ? { ...parties, frequency: repeat, occurrences, firstStartsAt: selection.startsAt }
              : { ...parties, startsAt: selection.startsAt };
            if (repeat ? seriesAllowed : bookingAllowed)
              void runSubmit(() => save.mutateAsync(input));
          }}
        >
          <fieldset disabled={save.isPending} className="grid min-w-0 gap-4 border-0 p-0">
            <FormField label="Doctor">
              {(props) => (
                <Select
                  {...props}
                  value={doctorId}
                  required
                  onChange={(event) => {
                    setDoctorId(event.target.value);
                    setRepeat('');
                    setSelection({ ...selection, startsAt: '' });
                  }}
                >
                  <option value="">Choose a doctor</option>
                  {doctors.map((doctor) => (
                    <option key={doctor.id} value={doctor.id}>
                      {doctor.displayName}
                    </option>
                  ))}
                </Select>
              )}
            </FormField>
            <SlotPicker
              selection={selection}
              onChange={setSelection}
              slots={slots}
              timezone={branch.timezone}
              doctorId={doctorId}
            />
            <FormField label="Reason (optional)">
              {(props) => (
                <textarea
                  {...props}
                  name="reason"
                  autoComplete="off"
                  maxLength={500}
                  rows={2}
                  className={controlClass}
                />
              )}
            </FormField>
            {seriesAllowed && (
              <div className="grid gap-3 sm:grid-cols-2">
                <FormField label="Repeat">
                  {(props) => (
                    <Select
                      {...props}
                      value={repeat}
                      onChange={(event) => setRepeat(event.target.value as typeof repeat)}
                    >
                      <option value="">Does not repeat</option>
                      <option value="weekly">Weekly</option>
                      <option value="biweekly">Biweekly</option>
                    </Select>
                  )}
                </FormField>
                {repeat && (
                  <FormField label="Occurrences">
                    {(props) => (
                      <Input
                        {...props}
                        type="number"
                        min={2}
                        max={12}
                        required
                        value={occurrences}
                        onChange={(event) => setOccurrences(event.target.valueAsNumber)}
                      />
                    )}
                  </FormField>
                )}
              </div>
            )}
          </fieldset>
          {save.isError && <LoadError error={save.error} />}
          {!!conflicts.length && (
            <ul className="list-disc pl-5" aria-label="Conflicting dates">
              {conflicts.map(({ startsAt, reason }) => (
                <li key={startsAt}>
                  {displayDay(branchDate(new Date(startsAt), branch.timezone))},{' '}
                  {clock(new Date(startsAt))} ·{' '}
                  {Object.hasOwn(conflictLabels, reason) ? conflictLabels[reason] : 'Unavailable'}
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="submit"
              disabled={!!disabledReason}
              aria-describedby={disabledReason ? submitHelp : undefined}
            >
              {repeat ? 'Book series' : 'Book appointment'}
            </Button>
            <p id={submitHelp} role="status" className="text-sm text-muted-foreground">
              {disabledReason}
            </p>
            <Button type="button" tone="quiet" disabled={save.isPending} onClick={onClose}>
              Close
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
