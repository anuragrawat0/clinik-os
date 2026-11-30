'use client';

import { ChevronsUpDown } from 'lucide-react';
import { useState, type ComponentProps } from 'react';
import { cn } from '@/lib/utils';
import { Button } from './button';
import { Command, type CommandOption } from './command';
import { Popover, PopoverContent, PopoverTrigger } from './popover';

// Part B uses Combobox, Command and Popover for the country field.
export function Combobox({
  options,
  value,
  onValueChange,
  name,
  searchLabel,
  placeholder,
  disabled,
  className,
  ...props
}: Pick<
  ComponentProps<'button'>,
  'id' | 'aria-describedby' | 'aria-invalid' | 'disabled' | 'className'
> & {
  options: readonly CommandOption[];
  value: string;
  onValueChange: (value: string) => void;
  name?: string;
  searchLabel: string;
  placeholder: string;
}) {
  const [open, setOpen] = useState(false);
  const selected = options.find((option) => option.value === value);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      {name && <input type="hidden" name={name} value={value} disabled={disabled} />}
      <PopoverTrigger asChild>
        <Button
          type="button"
          tone="quiet"
          disabled={disabled}
          className={cn(
            'w-full justify-between border-input text-left font-normal aria-invalid:border-destructive',
            className,
          )}
          {...props}
        >
          <span>{selected?.label ?? placeholder}</span>
          <ChevronsUpDown aria-hidden="true" className="text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        aria-label={searchLabel}
        className="w-[max(14rem,var(--radix-popover-trigger-width))] max-w-[calc(100vw-2rem)]"
      >
        <Command
          value={value}
          options={options}
          searchLabel={searchLabel}
          onSelect={(next) => {
            onValueChange(next);
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
