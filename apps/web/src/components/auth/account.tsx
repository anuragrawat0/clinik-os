'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { clinicLanding } from '@/features/m1/permissions';
import { useMe, useLogout } from '@/features/m1/session';
import { clinicPath } from '@/features/m1/shell';
import { displayError, sessionEndedPath } from '@/lib/api-client/problems';
import { useSingleFlightSubmit } from '@/lib/use-single-flight-submit';

export function Account() {
  const router = useRouter();
  const account = useMe();
  const logout = useLogout();
  const runSubmit = useSingleFlightSubmit();
  const data = account.data;
  const target =
    data === null
      ? sessionEndedPath
      : data?.user.isPlatformAdmin
        ? '/admin/organizations'
        : data?.memberships.length === 1
          ? clinicPath(data.memberships[0].organizationSlug) +
            clinicLanding(data.memberships[0].roles)
          : !data?.memberships.length && data?.patientProfiles?.length
            ? '/portal'
            : null;

  useEffect(() => {
    if (target && !account.isFetching) router.replace(target);
  }, [account.isFetching, router, target]);

  if (account.isPending || target)
    return (
      <>
        <h1 id="auth-title">Your account</h1>
        <LoadingSkeleton label="Loading your workspace…" rows={2} />
      </>
    );

  return (
    <>
      <h1 id="auth-title">
        {data && data.memberships.length > 1 ? 'Choose a clinic' : 'Your account'}
      </h1>
      {account.isError && (
        <p role="alert" className="text-destructive">
          {displayError(account.error)}
        </p>
      )}
      {account.isError && <Link href="/login">Sign in</Link>}
      {data?.patientProfiles?.length ? <Link href="/portal">My video visits</Link> : null}
      {data &&
        (data.memberships.length > 1 ? (
          <ul className="m-0 grid list-none gap-2 p-0" aria-label="Your clinics">
            {data.memberships.map((membership) => (
              <li key={membership.organizationId}>
                <Link
                  className="block rounded-md border border-border px-3 py-2 hover:bg-muted"
                  href={clinicPath(membership.organizationSlug) + clinicLanding(membership.roles)}
                >
                  {membership.organizationName}
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <dl>
            <div>
              <dt>Name</dt>
              <dd>{data.user.fullName}</dd>
            </div>
            <div>
              <dt>Email</dt>
              <dd>{data.user.email}</dd>
            </div>
          </dl>
        ))}
      {logout.isError && (
        <p className="text-destructive" role="alert">
          {displayError(logout.error)}
        </p>
      )}
      {data && (
        <Button
          type="button"
          tone="quiet"
          disabled={logout.isPending}
          onClick={() => void runSubmit(() => logout.mutateAsync())}
        >
          Sign out
        </Button>
      )}
    </>
  );
}
