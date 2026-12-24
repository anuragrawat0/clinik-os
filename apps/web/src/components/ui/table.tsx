import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

/** `flush` drops the surface for a table that already sits inside a card. */
export function Table({
  className,
  flush = false,
  ...props
}: ComponentProps<'table'> & { flush?: boolean }) {
  return (
    <div className={cn('overflow-x-auto', !flush && 'rounded-xl bg-card px-4 py-3 sm:px-6')}>
      <table
        className={cn('w-full border-collapse text-left text-sm leading-5', className)}
        {...props}
      />
    </div>
  );
}

export function TableHead({ className, ...props }: ComponentProps<'th'>) {
  return (
    <th
      className={cn(
        'py-2.5 pr-3 align-top font-medium text-subtle-foreground last:pr-0',
        className,
      )}
      {...props}
    />
  );
}

export function TableRow({ className, ...props }: ComponentProps<'tr'>) {
  return (
    <tr
      className={cn(
        'border-0 border-b border-solid border-border [tbody>&:last-child]:border-b-0',
        className,
      )}
      {...props}
    />
  );
}

export function TableCell({ className, ...props }: ComponentProps<'td'>) {
  return <td className={cn('py-3 pr-3 align-top break-words last:pr-0', className)} {...props} />;
}
