import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

/**
 * `flush` drops the surface for a table that already sits inside a card. `stack` turns each row
 * into two lines where room is short; its cells say where they go with `place`.
 */
export function Table({
  className,
  flush = false,
  stack = false,
  ...props
}: ComponentProps<'table'> & { flush?: boolean; stack?: boolean }) {
  return (
    <div
      className={cn(
        'overflow-x-auto',
        !flush && 'rounded-xl bg-card px-4 py-3 [container:page-table/inline-size] sm:px-6',
      )}
    >
      <table
        role="table"
        className={cn(
          'w-full border-collapse text-left text-sm leading-5',
          stack && 'stack-table',
          className,
        )}
        {...props}
      />
    </div>
  );
}

/** A link that opens the record of its row. Its cell needs no vertical padding of its own. */
export const rowLink =
  'inline-flex min-h-11 items-center font-semibold text-primary wrap-anywhere hover:underline';

/** Where a cell goes in a stacked row: first line left or right, second line left or right. */
type Place = { place?: 'title' | 'value' | 'detail' | 'status' };

export function TableHead({ className, scope, place, ...props }: ComponentProps<'th'> & Place) {
  const row = scope === 'row';
  return (
    <th
      role={row ? 'rowheader' : 'columnheader'}
      scope={scope}
      data-place={place}
      className={cn(
        'pr-3 last:pr-0',
        row
          ? 'py-3 align-middle font-semibold break-words'
          : 'py-2.5 align-top font-medium text-subtle-foreground',
        className,
      )}
      {...props}
    />
  );
}

export function TableRow({ className, ...props }: ComponentProps<'tr'>) {
  return (
    <tr
      role="row"
      className={cn(
        'border-0 border-b border-solid border-border [tbody>&:last-child]:border-b-0',
        className,
      )}
      {...props}
    />
  );
}

/** `label` names a value on a phone, where the column heading is not visible. */
export function TableCell({
  className,
  place,
  label,
  ...props
}: ComponentProps<'td'> & Place & { label?: string }) {
  return (
    <td
      role="cell"
      data-place={place}
      data-label={label}
      className={cn('py-3 pr-3 align-middle break-words last:pr-0', className)}
      {...props}
    />
  );
}
