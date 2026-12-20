'use client';

import { isStaffRole, type RoleScope } from '@clinik/shared';
import { useQueryClient } from '@tanstack/react-query';
import {
  BadgeCheck,
  Building2,
  CalendarDays,
  ChevronDown,
  CircleUserRound,
  ClipboardList,
  FileCheck2,
  Clock3,
  Cross,
  GitBranch,
  LayoutDashboard,
  LogOut,
  ReceiptText,
  ScrollText,
  Settings,
  Stethoscope,
  Tags,
  UsersRound,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { Select } from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { sessionEndedPath } from '@/lib/api-client/problems';
import type { components } from '@/lib/api-client/schema';
import { clinicNavigation } from './permissions';
import { useLogout, useMe } from './session';
import { LoadError, Unavailable, useSingleFlightSubmit } from './ui';

type Account = components['schemas']['MeResponseDto'];
type Membership = Account['memberships'][number];
const Clinic = createContext<{
  membership: Membership;
  roles: RoleScope[];
  user: Account['user'];
} | null>(null);
const navIcons = {
  '': LayoutDashboard,
  '/patients': ClipboardList,
  '/patients/verification-queue': BadgeCheck,
  '/doctors': Stethoscope,
  '/calendar': CalendarDays,
  '/billing/invoices': ReceiptText,
  '/billing/claims': FileCheck2,
  '/billing/services': Tags,
  '/today': Clock3,
  '/settings/branches': GitBranch,
  '/settings/members': UsersRound,
  '/audit': ScrollText,
  '/settings': Settings,
};
const mainClass = 'min-w-0 px-4 py-6 sm:px-7 lg:px-9';

export const clinicPath = (slug: string) => `/o/${encodeURIComponent(slug)}`;

export function useClinic() {
  const value = useContext(Clinic);
  if (!value) throw new Error('Clinic workspace context is missing');
  return value;
}

function WorkspaceHeader({ account, selected }: { account: Account; selected?: string }) {
  const router = useRouter();
  const logout = useLogout();
  const runSubmit = useSingleFlightSubmit();
  return (
    <header className="relative z-10 flex min-h-16 flex-wrap items-center justify-between gap-3 border-0 border-b border-solid border-border bg-card px-4 py-3 sm:px-7">
      <Link className="inline-flex items-center gap-2.5 rounded-sm text-base font-bold" href="/app">
        <span className="grid size-9 place-items-center rounded-lg bg-primary text-primary-foreground">
          <Cross className="size-4" aria-hidden="true" />
        </span>
        Clinik OS
      </Link>
      <div className="flex min-w-0 flex-wrap items-center gap-3 sm:gap-4">
        {(account.memberships.length > 0 || selected) && (
          <FormField
            label={<span className="sr-only">Switch clinic</span>}
            className="block w-52 max-w-full"
          >
            {(props) => (
              <Select
                {...props}
                value={selected ?? ''}
                className="text-sm"
                onChange={(event) => {
                  if (event.target.value) router.push(clinicPath(event.target.value));
                }}
              >
                {!selected && <option value="">Choose a clinic</option>}
                {account.memberships.map((membership) => (
                  <option key={membership.organizationId} value={membership.organizationSlug}>
                    {membership.organizationName}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
        )}
        <details
          className="group relative min-w-0"
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || !event.currentTarget.open) return;
            event.preventDefault();
            event.currentTarget.open = false;
            event.currentTarget.querySelector('summary')?.focus();
          }}
        >
          <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 rounded-md px-2 text-sm font-semibold hover:bg-muted group-open:bg-muted [&::-webkit-details-marker]:hidden">
            <CircleUserRound aria-hidden="true" className="size-5 shrink-0 text-primary" />
            <span className="max-w-40 truncate">{account.user.fullName}</span>
            <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          </summary>
          <div className="absolute right-0 z-20 mt-2 grid w-64 max-w-[calc(100vw-2rem)] gap-2 rounded-lg border border-border bg-card p-2 text-sm shadow-lg">
            <p className="m-0 px-2 py-1 wrap-anywhere text-muted-foreground">
              {account.user.email}
            </p>
            <Separator />
            {account.user.isPlatformAdmin && (
              <Link
                className="flex items-center gap-2 rounded-md px-2 py-2 font-semibold hover:bg-muted"
                href="/admin/organizations"
              >
                <Building2 aria-hidden="true" className="size-4" />
                Platform administration
              </Link>
            )}
            {!account.user.isPlatformAdmin && !!account.patientProfiles?.length && (
              <Link
                className="flex items-center gap-2 rounded-md px-2 py-2 font-semibold hover:bg-muted"
                href="/portal"
              >
                My video visits
              </Link>
            )}
            <Button
              type="button"
              tone="ghost"
              className="justify-start px-2"
              disabled={logout.isPending}
              onClick={() => void runSubmit(() => logout.mutateAsync())}
            >
              <LogOut aria-hidden="true" /> Sign out
            </Button>
            {logout.isError && <LoadError error={logout.error} />}
          </div>
        </details>
      </div>
    </header>
  );
}

function SignedIn({ children }: { children: (account: Account) => ReactNode }) {
  const router = useRouter();
  const cache = useQueryClient();
  const account = useMe();
  useEffect(() => {
    if (account.data === null) {
      cache.clear();
      router.replace(sessionEndedPath);
    }
  }, [account.data, cache, router]);

  return (
    <div className="min-h-svh bg-background text-foreground">
      {account.data ? (
        children(account.data)
      ) : (
        <main className={`${mainClass} mx-auto max-w-6xl`}>
          {account.isError ? (
            <LoadError error={account.error} />
          ) : (
            <LoadingSkeleton label="Loading your workspace…" />
          )}
        </main>
      )}
    </div>
  );
}

export function ClinicShell({ slug, children }: { slug: string; children: ReactNode }) {
  const pathname = usePathname();
  return (
    <SignedIn>
      {(account) => {
        const membership = account.memberships.find(
          ({ organizationSlug }) => organizationSlug === slug,
        );
        if (!membership)
          return (
            <>
              <WorkspaceHeader account={account} />
              <main className={`${mainClass} mx-auto max-w-6xl`}>
                <Unavailable />
              </main>
            </>
          );
        const roles = membership.roles.flatMap(({ role, branchId }) =>
          isStaffRole(role) ? [{ role, branchId }] : [],
        );
        if (pathname?.endsWith('/room'))
          return (
            <Clinic.Provider value={{ membership, roles, user: account.user }}>
              <main className={`${mainClass} mx-auto max-w-[100rem]`}>
                <a
                  className="mb-4 inline-block text-primary underline"
                  href={`${clinicPath(slug)}/today`}
                >
                  Back to Today
                </a>
                {children}
              </main>
            </Clinic.Provider>
          );
        return (
          <Clinic.Provider value={{ membership, roles, user: account.user }}>
            <WorkspaceHeader account={account} selected={slug} />
            <div className="mx-auto grid min-h-[calc(100svh-4rem)] max-w-[100rem] md:grid-cols-[13rem_minmax(0,1fr)] xl:grid-cols-[15rem_minmax(0,1fr)]">
              <aside className="min-w-0 border-0 border-b border-solid border-border bg-card p-3 md:border-r md:border-b-0 md:p-4">
                <div className="flex items-center gap-2.5 px-2 py-3 text-sm font-semibold wrap-anywhere">
                  <Building2 aria-hidden="true" className="size-4 shrink-0 text-primary" />
                  {membership.organizationName}
                </div>
                <Separator className="my-2" />
                <nav className="flex flex-wrap gap-1 md:grid" aria-label="Clinic navigation">
                  {clinicNavigation(roles, account.user.isPlatformAdmin).map(({ path, label }) => {
                    const href = clinicPath(slug) + path;
                    const Icon = navIcons[path];
                    return (
                      <Link
                        className="flex min-h-10 items-center gap-2.5 rounded-md px-2.5 py-2 text-sm font-semibold text-muted-foreground hover:bg-muted hover:text-foreground aria-[current=page]:bg-secondary aria-[current=page]:text-secondary-foreground"
                        key={path}
                        href={href}
                        aria-current={href === pathname ? 'page' : undefined}
                      >
                        <Icon aria-hidden="true" className="size-4 shrink-0" />
                        {label}
                      </Link>
                    );
                  })}
                </nav>
              </aside>
              <main className={mainClass}>{children}</main>
            </div>
          </Clinic.Provider>
        );
      }}
    </SignedIn>
  );
}

export function PlatformShell({ children }: { children: ReactNode }) {
  return (
    <SignedIn>
      {(account) => (
        <>
          <WorkspaceHeader account={account} />
          <main className={`${mainClass} mx-auto max-w-6xl`}>
            {account.user.isPlatformAdmin ? children : <Unavailable />}
          </main>
        </>
      )}
    </SignedIn>
  );
}
