'use client';

import { isStaffRole, type RoleScope } from '@clinik/shared';
import { useQueryClient } from '@tanstack/react-query';
import {
  BadgeCheck,
  Building2,
  CalendarDays,
  ClipboardList,
  FileCheck2,
  Clock3,
  GitBranch,
  LayoutDashboard,
  LogOut,
  Menu,
  ReceiptText,
  ScrollText,
  Settings,
  Stethoscope,
  Tags,
  UsersRound,
  Video,
  X,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  createContext,
  Fragment,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { BrandMark } from '@/components/brand';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { FormField } from '@/components/ui/form-field';
import { Select } from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { sessionEndedPath } from '@/lib/api-client/problems';
import type { components } from '@/lib/api-client/schema';
import { useBranches } from './clinic-data';
import { clinicNavigation, groupNavigation, roleLabel } from './permissions';
import { useMe } from './session';
import { SignOutDialog } from './sign-out';
import { BackLink, LoadError, ReadError, Unavailable } from './ui';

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
const mainClass = 'min-w-0 px-4 py-5';
const menuItem =
  'flex min-h-11 items-center gap-2.5 rounded-md px-3 font-semibold hover:bg-muted [&_svg]:size-4 [&_svg]:shrink-0';

type NavigationGroup = {
  heading: string | null;
  links: { href: string; label: string; Icon: LucideIcon }[];
};
type Navigation = { label: string; title?: string; groups: NavigationGroup[] };

export const clinicPath = (slug: string) => `/o/${encodeURIComponent(slug)}`;

export function useClinic() {
  const value = useContext(Clinic);
  if (!value) throw new Error('Clinic workspace context is missing');
  return value;
}

function Logo() {
  return (
    <Link
      className="inline-flex min-h-11 items-center gap-2.5 rounded-sm text-lg font-bold"
      href="/app"
    >
      <BrandMark />
      Clinik OS
    </Link>
  );
}

function ClinicSwitcher({ account, selected }: { account: Account; selected?: string }) {
  const router = useRouter();
  if (!account.memberships.length && !selected) return null;
  return (
    <FormField label={<span className="sr-only">Switch clinic</span>} className="block">
      {(props) => (
        <Select
          {...props}
          value={selected ?? ''}
          className="text-sm font-semibold"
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
  );
}

function NavigationLinks({
  navigation: { label, title, groups },
  onNavigate,
}: {
  navigation: Navigation;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const id = useId();
  return (
    <nav className="grid gap-0.5" aria-label={label}>
      {title && <p className="m-0 px-3 pt-0.5 pb-2 text-xs text-subtle-foreground">{title}</p>}
      {groups.map(({ heading, links }) => (
        <div
          key={heading}
          className="grid gap-0.5"
          role={heading ? 'group' : undefined}
          aria-labelledby={heading ? `${id}-${heading}` : undefined}
        >
          {heading && (
            <p
              id={`${id}-${heading}`}
              className="m-0 px-3 pt-4 pb-1.5 text-xs text-subtle-foreground"
            >
              {heading}
            </p>
          )}
          {links.map(({ href, label, Icon }) => (
            <Link
              className="flex min-h-11 items-center gap-3 rounded-md px-3 text-sm font-medium text-muted-foreground hover:bg-background aria-[current=page]:bg-primary aria-[current=page]:font-semibold aria-[current=page]:text-primary-foreground"
              key={href}
              href={href}
              aria-current={href === pathname ? 'page' : undefined}
              onClick={onNavigate}
            >
              <Icon aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.7} />
              {label}
            </Link>
          ))}
        </div>
      ))}
    </nav>
  );
}

/** Phones only. Radix traps focus, closes on Escape and returns focus to the button. */
function NavigationDrawer({
  account,
  selected,
  navigation,
}: {
  account: Account;
  selected?: string;
  navigation?: Navigation;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    // The sidebar replaces the drawer from 768 px, so a modal must not stay open behind it.
    const wide = window.matchMedia('(width >= 48rem)');
    const update = () => {
      if (wide.matches) setOpen(false);
    };
    wide.addEventListener('change', update);
    return () => wide.removeEventListener('change', update);
  }, [open]);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" tone="ghost" size="icon" className="md:hidden" aria-label="Open menu">
          <Menu aria-hidden="true" className="size-6!" />
        </Button>
      </DialogTrigger>
      <DialogContent
        aria-describedby={undefined}
        className="inset-y-0 left-0 max-h-dvh w-72 max-w-[calc(100vw-3rem)] translate-x-0 translate-y-0 content-start rounded-l-none p-3.5 sm:p-3.5"
      >
        <DialogTitle className="sr-only">Menu</DialogTitle>
        <div className="flex items-center justify-between gap-3 pl-2">
          <span className="inline-flex items-center gap-2.5 text-lg font-bold" aria-hidden="true">
            <BrandMark />
            Clinik OS
          </span>
          <DialogClose asChild>
            <Button type="button" tone="ghost" size="icon" aria-label="Close menu">
              <X aria-hidden="true" className="size-5!" />
            </Button>
          </DialogClose>
        </div>
        <ClinicSwitcher account={account} selected={selected} />
        {navigation && (
          <NavigationLinks navigation={navigation} onNavigate={() => setOpen(false)} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function AssignedRoles() {
  const { membership, roles } = useClinic();
  const id = useId();
  const hasBranchAssignments = roles.some(({ branchId }) => branchId !== null);
  const branches = useBranches(membership.organizationId, hasBranchAssignments);
  const names = new Map(branches.data?.map(({ id, name }) => [id, name]));
  return (
    <div className="grid gap-1.5 px-3 py-1">
      <p id={id} className="m-0 text-xs text-subtle-foreground">
        Your roles
      </p>
      {hasBranchAssignments && branches.isError && <ReadError error={branches.error} />}
      {hasBranchAssignments && branches.isPending ? (
        <LoadingSkeleton label="Loading assigned branches…" rows={1} />
      ) : roles.length ? (
        <ul className="m-0 grid list-none gap-1 p-0" aria-labelledby={id}>
          {roles.map(({ role, branchId }) => (
            <li key={`${role}:${branchId ?? ''}`} className="wrap-anywhere">
              <strong className="font-semibold">
                {isStaffRole(role) ? roleLabel[role] : role}
              </strong>
              {branchId !== null
                ? `, ${names.get(branchId) ?? 'assigned branch'}`
                : ', all branches'}
            </li>
          ))}
        </ul>
      ) : (
        <p className="m-0">You have no assigned staff roles.</p>
      )}
    </div>
  );
}

function initials(name: string) {
  const words = name
    .trim()
    .replace(/^dr\.?\s+/i, '')
    .split(/\s+/);
  return [words[0], words.length > 1 ? words.at(-1) : '']
    .map((word) => [...(word ?? '')][0] ?? '')
    .join('')
    .toUpperCase();
}

function AccountMenu({ account, showRoles }: { account: Account; showRoles: boolean }) {
  const menu = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (menu.current && event.target instanceof Node && !menu.current.contains(event.target))
        menu.current.open = false;
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);
  return (
    <>
      <details
        ref={menu}
        className="relative ml-auto"
        onToggle={(event) => setOpen(event.currentTarget.open)}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || !event.currentTarget.open) return;
          event.preventDefault();
          event.currentTarget.open = false;
          event.currentTarget.querySelector('summary')?.focus();
        }}
      >
        <summary className="grid size-11 cursor-pointer list-none place-items-center rounded-full bg-secondary text-sm font-bold text-secondary-foreground [&::-webkit-details-marker]:hidden">
          <span aria-hidden="true">{initials(account.user.fullName)}</span>
          <span className="sr-only">Your account, {account.user.fullName}</span>
        </summary>
        <div className="absolute right-0 z-20 mt-2 grid max-h-[calc(100dvh-6rem)] w-72 max-w-[calc(100vw-2rem)] gap-2 overflow-y-auto rounded-lg border border-border bg-card p-2 text-sm shadow-lg">
          <p className="m-0 px-3 py-1 wrap-anywhere">
            <strong className="block font-semibold">{account.user.fullName}</strong>
            <span className="text-muted-foreground">{account.user.email}</span>
          </p>
          <Separator />
          {showRoles && open && (
            <>
              <AssignedRoles />
              <Separator />
            </>
          )}
          {account.user.isPlatformAdmin && (
            <Link className={menuItem} href="/admin/organizations">
              <Building2 aria-hidden="true" />
              Platform administration
            </Link>
          )}
          {!account.user.isPlatformAdmin && !!account.patientProfiles?.length && (
            <Link className={menuItem} href="/portal">
              <Video aria-hidden="true" />
              My video visits
            </Link>
          )}
          <Button
            type="button"
            tone="ghost"
            className="justify-start gap-2.5 px-3"
            onClick={() => {
              // The menu closes, so the dialog gives focus back to the button that opened it.
              menu.current?.querySelector('summary')?.focus();
              if (menu.current) menu.current.open = false;
              setSigningOut(true);
            }}
          >
            <LogOut aria-hidden="true" /> Sign out
          </Button>
        </div>
      </details>
      {signingOut && <SignOutDialog onClose={() => setSigningOut(false)} />}
    </>
  );
}

function Workspace({
  account,
  selected,
  navigation,
  showRoles = false,
  children,
}: {
  account: Account;
  selected?: string;
  navigation?: Navigation;
  showRoles?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto max-w-[100rem] md:flex md:items-start md:gap-4 md:p-4">
      <aside className="sticky top-4 hidden min-h-[calc(100svh-2rem)] w-58 shrink-0 content-start gap-[18px] rounded-xl bg-card px-3.5 py-4 md:grid md:max-h-[calc(100svh-2rem)] md:overflow-y-auto">
        <div className="px-3">
          <Logo />
        </div>
        <ClinicSwitcher account={account} selected={selected} />
        {navigation && <NavigationLinks navigation={navigation} />}
      </aside>
      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-30 flex items-center gap-1 border-b border-border bg-card px-3 py-2 md:relative md:top-auto md:z-10 md:ml-auto md:h-[60px] md:w-fit md:border-0 md:bg-transparent md:p-0">
          <NavigationDrawer account={account} selected={selected} navigation={navigation} />
          <div className="md:hidden">
            <Logo />
          </div>
          <AccountMenu account={account} showRoles={showRoles} />
        </header>
        <main className={`workspace-main ${mainClass} md:p-0`}>{children}</main>
      </div>
    </div>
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
        // Another person can sign in from another tab. Nothing on this page carries over to them.
        <Fragment key={account.data.user.id}>{children(account.data)}</Fragment>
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
            <Workspace account={account}>
              <Unavailable />
            </Workspace>
          );
        const roles = membership.roles.flatMap(({ role, branchId }) =>
          isStaffRole(role) ? [{ role, branchId }] : [],
        );
        if (pathname?.endsWith('/room'))
          return (
            <Clinic.Provider value={{ membership, roles, user: account.user }}>
              <main className={`${mainClass} mx-auto max-w-[100rem]`}>
                <BackLink reload href={`${clinicPath(slug)}/today`}>
                  Back to Today
                </BackLink>
                {children}
              </main>
            </Clinic.Provider>
          );
        const groups = groupNavigation(clinicNavigation(roles, account.user.isPlatformAdmin));
        return (
          <Clinic.Provider value={{ membership, roles, user: account.user }}>
            <Workspace
              account={account}
              selected={slug}
              showRoles
              navigation={{
                label: 'Clinic navigation',
                groups: groups.map(({ heading, links }) => ({
                  heading,
                  links: links.map(({ path, label }) => ({
                    href: clinicPath(slug) + path,
                    label,
                    Icon: navIcons[path],
                  })),
                })),
              }}
            >
              {children}
            </Workspace>
          </Clinic.Provider>
        );
      }}
    </SignedIn>
  );
}

const platformNavigation: Navigation = {
  label: 'Platform administration',
  title: 'Platform administration',
  groups: [
    {
      heading: null,
      links: [{ href: '/admin/organizations', label: 'Organizations', Icon: Building2 }],
    },
  ],
};

export function PlatformShell({ children }: { children: ReactNode }) {
  return (
    <SignedIn>
      {(account) => (
        <Workspace
          account={account}
          navigation={account.user.isPlatformAdmin ? platformNavigation : undefined}
        >
          {account.user.isPlatformAdmin ? children : <Unavailable />}
        </Workspace>
      )}
    </SignedIn>
  );
}
