'use client';

import { Badge } from '@/components/ui/badge';
import { FormField } from '@/components/ui/form-field';
import { Select } from '@/components/ui/select';
import { statusLabel, type Appointment } from './appointment-data';

export const statusTone = {
  scheduled: 'neutral',
  confirmed: 'info',
  checked_in: 'positive',
  in_progress: 'solid',
  completed: 'neutral',
  cancelled: 'negative',
  no_show: 'negative',
} as const satisfies Record<Appointment['status'], string>;

export function AppointmentStatusBadge({
  status,
  mode,
}: {
  status: Appointment['status'];
  mode?: Appointment['visitMode'];
}) {
  return (
    <Badge tone={statusTone[status]}>
      {statusLabel[status] + (mode ? ` · ${visitModeLabel(mode)}` : '')}
    </Badge>
  );
}

export function visitModeLabel(mode: Appointment['visitMode']) {
  return mode && (mode === 'video' ? 'Video' : 'In person');
}

export function BranchPicker({
  options,
  value,
  onChange,
}: {
  options: readonly { id: string; name: string }[];
  value?: string;
  onChange: (id: string) => void;
}) {
  if (!options.length) return null;
  return (
    <FormField
      label={<span className="font-normal text-muted-foreground">Branch</span>}
      className="flex items-center gap-2.5"
    >
      {(props) => (
        <Select
          {...props}
          className="min-w-32 max-w-56 text-sm"
          value={value ?? ''}
          onChange={(event) => onChange(event.target.value)}
        >
          {options.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </Select>
      )}
    </FormField>
  );
}
