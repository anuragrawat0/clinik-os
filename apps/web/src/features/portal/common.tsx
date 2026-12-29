'use client';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { KeptRows } from '@/features/m1/kept-rows';
import { SignOutDialog } from '@/features/m1/sign-out';
import { BackLink } from '@/features/m1/ui';
import { apiClient } from '@/lib/api-client/client';
import { resourceData } from '@/lib/api-client/problems';
import type { components } from '@/lib/api-client/schema';
import { useReportLoad } from './tab-panel';

export type Schema = components['schemas'];
export type Profile = Schema['LinkedProfileDto'];
export const linkStyle =
  'inline-flex min-h-11 w-fit items-center font-semibold text-primary underline-offset-4 hover:underline';
// The safe-area insets matter only on the pages that draw to the edge of the screen.
const column =
  'mx-auto w-full max-w-3xl pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))]';
export const portalName = 'Patient portal';
export const sectionTitle = 'mx-1 mt-2.5 text-[1.1875rem] leading-6 first:mt-0';
export const portalMain = `${column} grid grid-cols-[minmax(0,1fr)] content-start gap-3 pt-5 pb-8 text-base leading-6 wrap-anywhere md:pt-7`;
export const options = { gcTime: 0, retry: false, refetchOnWindowFocus: false } as const;

/** The coloured band at the top of every portal page. */
export function PortalHeader({
  title,
  patientName,
  signOut = false,
  action,
  children,
}: {
  title: string;
  patientName?: string;
  signOut?: boolean;
  action?: { label: string; run: () => void };
  children?: ReactNode;
}) {
  const [asking, setAsking] = useState(false);
  return (
    <header className="bg-primary text-primary-foreground [--ring:var(--primary-foreground)]">
      <div className={`${column} grid gap-3 pt-3 pb-5`}>
        <div className="flex min-h-11 items-center justify-between gap-3">
          <span className="font-semibold">{title !== portalName && portalName}</span>
          {signOut && (
            <Button
              tone="ghost"
              className="-mr-4 text-base text-primary-foreground hover:bg-primary-hover"
              onClick={() => setAsking(true)}
            >
              Sign out
            </Button>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="grid min-w-0 gap-1 wrap-anywhere">
            <h1 className="text-[1.75rem] leading-[1.15] font-semibold tracking-[-0.02em]">
              {title}
            </h1>
            {patientName && <p className="m-0 text-lg leading-6">{patientName}</p>}
          </div>
          {action && (
            <Button
              tone="ghost"
              className="border-primary-outline text-primary-foreground hover:bg-primary-hover"
              onClick={action.run}
            >
              {action.label}
            </Button>
          )}
        </div>
        {children}
      </div>
      {asking && <SignOutDialog onClose={() => setAsking(false)} />}
    </header>
  );
}

/** The way back from a portal page that has no tabs. It leaves through a full page load. */
export function BackToPortal() {
  return (
    <BackLink reload href="/portal">
      Back to portal
    </BackLink>
  );
}

export function useDirectory(slug: string) {
  return useQuery({
    ...options,
    queryKey: ['directory', slug],
    queryFn: async ({ signal }) =>
      resourceData(
        await apiClient.GET('/api/v1/portal/orgs/{slug}', { params: { path: { slug } }, signal }),
      ),
  });
}
export function when(iso: string, timeZone = 'UTC') {
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(iso));
}
export function Results<T>({
  query,
  empty,
  scope = '',
  children,
}: {
  query: Pick<
    UseQueryResult<T[]>,
    'data' | 'error' | 'isError' | 'isPending' | 'fetchStatus' | 'failureReason'
  >;
  empty: string;
  /** Whose rows these are. Old rows stay, dimmed, only while this stays the same. */
  scope?: string;
  children: (rows: T[]) => ReactNode;
}) {
  useReportLoad(query);
  return (
    <KeptRows
      scope={scope}
      queries={[query]}
      loading="Loading"
      rows={2}
      className="grid grid-cols-[minmax(0,1fr)] gap-3"
    >
      {!query.error &&
        query.data &&
        (query.data.length ? (
          children(query.data)
        ) : (
          <p className="m-0 text-muted-foreground">{empty}</p>
        ))}
    </KeptRows>
  );
}
