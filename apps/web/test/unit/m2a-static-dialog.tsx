import type { ComponentProps } from 'react';
import type { Dialog } from '@/features/m1/ui';

// The server-rendered workflow harness inspects dialog contents and callbacks.
// The browser tests exercise Radix's portal, dismissal, and focus behavior.
export function StaticDialog({ title, children, confirmation }: ComponentProps<typeof Dialog>) {
  return (
    <div role={confirmation ? 'alertdialog' : 'dialog'} aria-label={title}>
      {confirmation?.message}
      {children}
      {confirmation?.action}
    </div>
  );
}
