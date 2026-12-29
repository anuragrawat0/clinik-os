'use client';

import { canonicalTimeZone, isValidTimeZone, timeZoneOptions } from '@clinik/shared';
import { useMutation } from '@tanstack/react-query';
import { ChevronLeft } from 'lucide-react';
import Link from 'next/link';
import { useRef, type ReactNode, type RefObject } from 'react';
import { useHydrated } from '@/components/auth/use-hydrated';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import {
  Dialog as RadixDialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from '@/components/ui/dialog';
import { FormField } from '@/components/ui/form-field';
import { Select } from '@/components/ui/select';
import { displayError, displayReadError } from '@/lib/api-client/problems';
import { useSingleFlightSubmit } from '@/lib/use-single-flight-submit';
import { cn } from '@/lib/utils';

export { useSingleFlightSubmit };

export function Notice({ children, alert = false }: { children: ReactNode; alert?: boolean }) {
  return (
    <p
      className={cn(
        'my-2 rounded-md px-3.5 py-3 text-sm leading-5 wrap-anywhere',
        alert ? 'bg-danger text-danger-foreground' : 'bg-secondary text-secondary-foreground',
      )}
      role={alert ? 'alert' : 'status'}
    >
      {children}
    </p>
  );
}

export function LoadError({ error }: { error: unknown }) {
  return <Notice alert>{displayError(error)}</Notice>;
}

export function ReadError({ error }: { error: unknown }) {
  return <Notice alert>{displayReadError(error)}</Notice>;
}

export function Heading({
  title,
  detail,
  actions,
}: {
  title: string;
  detail?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="mb-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-3.5 md:px-2">
      <div className="min-w-0">
        <h1 className="m-0 text-[1.625rem] leading-tight font-semibold tracking-[-0.02em] wrap-anywhere sm:text-3xl">
          {title}
        </h1>
        {detail}
      </div>
      {actions}
    </header>
  );
}

/**
 * A link to the page above this one. It comes before the page heading. `reload` leaves through a
 * full page load.
 */
export function BackLink({
  href,
  reload = false,
  children,
}: {
  href: string;
  reload?: boolean;
  children: ReactNode;
}) {
  const Anchor = reload ? 'a' : Link;
  return (
    <Anchor
      href={href}
      className="back-link flex min-h-11 w-fit items-center gap-1 font-semibold text-primary hover:underline md:px-2"
    >
      <ChevronLeft aria-hidden="true" className="-ml-1 size-5" />
      {children}
    </Anchor>
  );
}

/** What a list shows when it has nothing to list. */
export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-xl bg-card p-4 text-muted-foreground sm:px-[22px]">{children}</p>;
}

export function Unavailable() {
  return (
    <>
      <Heading title="Page not found" />
      <p className="text-sm text-muted-foreground">This page is unavailable for your account.</p>
    </>
  );
}

export function textField(data: FormData, name: string): string {
  return String(data.get(name) ?? '').trim();
}

const timezones = timeZoneOptions();

export function Timezone({ initial = 'UTC' }: { initial?: string }) {
  const validInitial = isValidTimeZone(initial);
  const zone = canonicalTimeZone(initial);
  return (
    <FormField label="Time zone">
      {(props) => (
        <Select {...props} name="timezone" defaultValue={validInitial ? zone : ''} required>
          {!validInitial && (
            <option value="" disabled>
              Select a supported time zone
            </option>
          )}
          {validInitial && !timezones.includes(zone) && <option>{zone}</option>}
          {timezones.map((zone) => (
            <option key={zone}>{zone}</option>
          ))}
        </Select>
      )}
    </FormField>
  );
}

export function FormDialog({
  title,
  submit,
  submitDisabled = false,
  onClose,
  action,
  children,
  message,
  tone = message === undefined ? 'primary' : 'destructive',
  returnFocus,
}: {
  title: string;
  submit: string;
  submitDisabled?: boolean;
  onClose: () => void;
  action: (values: FormData) => Promise<void>;
  children?: ReactNode;
  message?: string;
  /** A question is red unless its action destroys nothing. */
  tone?: 'primary' | 'destructive';
  returnFocus?: RefObject<HTMLElement | null>;
}) {
  const hydrated = useHydrated();
  const mutation = useMutation({ mutationFn: action, onSuccess: onClose });
  const runSubmit = useSingleFlightSubmit();
  const opener = useRef<HTMLElement>(null);
  const isConfirmation = message !== undefined;
  const Close = isConfirmation ? AlertDialogCancel : DialogClose;
  function onOpenChange(open: boolean) {
    if (!open && !mutation.isPending) onClose();
  }
  const focusHandlers = {
    onOpenAutoFocus: () => {
      if (document.activeElement instanceof HTMLElement) opener.current = document.activeElement;
    },
    onCloseAutoFocus: (event: Event) => {
      const target = opener.current?.isConnected ? opener.current : returnFocus?.current;
      if (!target?.isConnected) return;
      event.preventDefault();
      target.focus();
    },
    onEscapeKeyDown: (event: KeyboardEvent) => {
      if (mutation.isPending) event.preventDefault();
    },
  };

  const form = (
    <form
      className="grid min-w-0 gap-4"
      method="post"
      aria-label={title}
      aria-busy={mutation.isPending}
      onSubmit={(event) => {
        event.preventDefault();
        if (!hydrated || submitDisabled || mutation.isPending) return;
        void runSubmit(() => mutation.mutateAsync(new FormData(event.currentTarget)));
      }}
    >
      {children && (
        <fieldset className="m-0 grid min-w-0 gap-4 border-0 p-0" disabled={mutation.isPending}>
          {children}
        </fieldset>
      )}
      {mutation.isError && <LoadError error={mutation.error} />}
      <div className="flex flex-wrap justify-end gap-2 border-0 border-t border-solid border-border pt-4">
        <Close asChild>
          <Button tone="quiet" type="button" disabled={mutation.isPending}>
            Cancel
          </Button>
        </Close>
        <Button
          tone={tone}
          type="submit"
          disabled={!hydrated || submitDisabled || mutation.isPending}
        >
          {submit}
        </Button>
      </div>
    </form>
  );

  return isConfirmation ? (
    <AlertDialog open onOpenChange={onOpenChange}>
      <AlertDialogContent {...focusHandlers}>
        <AlertDialogTitle>{title}</AlertDialogTitle>
        <AlertDialogDescription>{message}</AlertDialogDescription>
        {form}
      </AlertDialogContent>
    </AlertDialog>
  ) : (
    <RadixDialog open onOpenChange={onOpenChange}>
      <DialogContent
        {...focusHandlers}
        aria-describedby={undefined}
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogTitle>{title}</DialogTitle>
        {form}
      </DialogContent>
    </RadixDialog>
  );
}

export function Dialog({
  title,
  onClose,
  busy = false,
  wide = false,
  returnFocus,
  confirmation,
  children,
}: {
  title: string;
  onClose: () => void;
  busy?: boolean;
  wide?: boolean;
  returnFocus?: RefObject<HTMLElement | null>;
  confirmation?: { message: string; cancel: string; action: ReactNode };
  children: ReactNode;
}) {
  const opener = useRef<HTMLElement>(null);
  const focusHandlers = {
    onOpenAutoFocus: () => {
      if (document.activeElement instanceof HTMLElement) opener.current = document.activeElement;
    },
    onCloseAutoFocus: (event: Event) => {
      const target = returnFocus?.current ?? opener.current;
      if (!target?.isConnected) return;
      event.preventDefault();
      target.focus();
    },
    onEscapeKeyDown: (event: KeyboardEvent) => {
      if (busy) event.preventDefault();
    },
  };
  const onOpenChange = (open: boolean) => {
    if (!open && !busy) onClose();
  };
  const className = wide ? 'max-w-3xl' : undefined;

  return confirmation ? (
    <AlertDialog open onOpenChange={onOpenChange}>
      <AlertDialogContent className={className} {...focusHandlers}>
        <AlertDialogTitle>{title}</AlertDialogTitle>
        <AlertDialogDescription>{confirmation.message}</AlertDialogDescription>
        {children}
        <div className="flex flex-wrap justify-end gap-2">
          <AlertDialogCancel asChild>
            <Button type="button" tone="quiet" disabled={busy}>
              {confirmation.cancel}
            </Button>
          </AlertDialogCancel>
          {confirmation.action}
        </div>
      </AlertDialogContent>
    </AlertDialog>
  ) : (
    <RadixDialog open onOpenChange={onOpenChange}>
      <DialogContent
        className={className}
        {...focusHandlers}
        aria-describedby={undefined}
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogTitle>{title}</DialogTitle>
        {children}
      </DialogContent>
    </RadixDialog>
  );
}

export function Confirm({
  title,
  message,
  submit,
  tone,
  onClose,
  action,
}: {
  title: string;
  message: string;
  submit: string;
  tone?: 'primary' | 'destructive';
  onClose: () => void;
  action: () => Promise<void>;
}) {
  return (
    <FormDialog
      title={title}
      submit={submit}
      tone={tone}
      onClose={onClose}
      action={action}
      message={message}
    />
  );
}

export function LoadMore({
  load,
  busy,
  error,
}: {
  load: () => void;
  busy: boolean;
  error: unknown;
}) {
  return (
    <div className="mt-4">
      {error != null && <ReadError error={error} />}
      <Button tone="quiet" type="button" onClick={load} disabled={busy}>
        {busy ? 'Loading…' : 'Load more'}
      </Button>
    </div>
  );
}
