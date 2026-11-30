import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

export const controlClass =
  'min-w-0 w-full rounded-md border border-input bg-card px-3 py-2 font-sans text-base leading-5 font-normal text-foreground shadow-xs outline-offset-2 aria-invalid:border-destructive disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-70';

export function Input({ className, ...props }: ComponentProps<'input'>) {
  return (
    <input
      className={cn(controlClass, 'min-h-10 placeholder:text-muted-foreground', className)}
      {...props}
    />
  );
}
