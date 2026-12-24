import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

export function Checkbox({ className, ...props }: Omit<ComponentProps<'input'>, 'type'>) {
  return (
    <input
      {...props}
      type="checkbox"
      className={cn(
        "m-0 grid size-5 shrink-0 appearance-none place-content-center rounded-sm border border-input bg-card before:hidden before:size-3 before:bg-primary-foreground before:[clip-path:polygon(14%_44%,0_65%,50%_100%,100%_16%,80%_0,43%_62%)] before:content-[''] checked:border-primary checked:bg-primary checked:before:block disabled:opacity-65 forced-colors:appearance-auto",
        className,
      )}
    />
  );
}
