import type { ComponentProps } from 'react';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { clockTime, formatMinute } from './availability-time';

const slotLengths = [5, 10, 15, 20, 30, 45, 60, 90, 120];
const quarters = Array.from({ length: 97 }, (_, index) => index * 15);
type SelectProps = Omit<ComponentProps<'select'>, 'children'>;

function includeStored(options: number[], minutes: number) {
  return options.includes(minutes) ? options : [...options, minutes].sort((a, b) => a - b);
}

export function SlotLengthSelect({ minutes, ...props }: SelectProps & { minutes: number }) {
  return (
    <Select defaultValue={props.value === undefined ? minutes : undefined} {...props} required>
      {includeStored(slotLengths, minutes).map((length) => (
        <option key={length} value={length}>
          {length}
        </option>
      ))}
    </Select>
  );
}

export function QuarterHourSelect({
  minutes,
  end = false,
  ...props
}: SelectProps & { minutes: number; end?: boolean }) {
  const options = end ? quarters.slice(1) : quarters.slice(0, -1);
  return (
    <Select {...props} value={minutes} required>
      {includeStored(options, minutes).map((minute) => (
        <option key={minute} value={minute}>
          {clockTime(minute)}
          {minute === 1440 && ' (next day)'}
        </option>
      ))}
    </Select>
  );
}

const clockHours = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const clockMinutes = Array.from({ length: 60 }, (_, minute) => String(minute).padStart(2, '0'));

export function LocalDateTimeFields({ label, name }: { label: string; name: string }) {
  return (
    <fieldset className="m-0 grid min-w-0 gap-2 rounded-lg border border-border px-3.5 pb-3.5">
      <legend className="px-1 text-sm font-semibold">{label}</legend>
      <FormField label="Date">
        {(props) => <Input {...props} type="date" name={`${name}-date`} required />}
      </FormField>
      <div className="grid grid-cols-3 gap-2">
        <FormField label="Hour">
          {(props) => (
            <Select {...props} name={`${name}-hour`} defaultValue="" required>
              <option value="" disabled>
                Hour
              </option>
              {clockHours.map((hour) => (
                <option key={hour}>{hour}</option>
              ))}
            </Select>
          )}
        </FormField>
        <FormField label="Minute">
          {(props) => (
            <Select {...props} name={`${name}-minute`} defaultValue="00">
              {clockMinutes.map((minute) => (
                <option key={minute}>{minute}</option>
              ))}
            </Select>
          )}
        </FormField>
        <FormField label="AM/PM">
          {(props) => (
            <Select {...props} name={`${name}-period`} defaultValue="AM">
              <option>AM</option>
              <option>PM</option>
            </Select>
          )}
        </FormField>
      </div>
    </fieldset>
  );
}

export function readLocalDateTime(form: FormData, name: string): string {
  const date = form.get(`${name}-date`);
  const hour = Number(form.get(`${name}-hour`)) % 12;
  const minute = Number(form.get(`${name}-minute`));
  const period = form.get(`${name}-period`) === 'PM' ? 12 : 0;
  return `${date}T${formatMinute((hour + period) * 60 + minute)}`;
}
