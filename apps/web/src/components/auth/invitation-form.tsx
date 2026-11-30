'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { apiClient } from '@/lib/api-client/client';
import { checkResponse, displayError, responseData } from '@/lib/api-client/problems';
import { useSingleFlightSubmit } from '@/lib/use-single-flight-submit';
import { useHydrated } from './use-hydrated';

export function InvitationForm({ token }: { token: string }) {
  const router = useRouter();
  const cache = useQueryClient();
  const hydrated = useHydrated();
  const runSubmit = useSingleFlightSubmit();
  const [mode, setMode] = useState<'new' | 'existing'>('new');
  const params = { path: { token } };
  const preview = useQuery({
    queryKey: ['invitation', token],
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) =>
      responseData(await apiClient.GET('/api/v1/auth/invitations/{token}', { params, signal })),
  });

  const accept = useMutation({
    gcTime: 0,
    mutationFn: async (values: FormData | undefined) => {
      const password = String(values?.get('password') ?? '');
      if (values && mode === 'existing' && preview.data) {
        const login = await apiClient.POST('/api/v1/auth/login', {
          body: { email: preview.data.email, password },
        });
        checkResponse(login.response, login.error);
      }
      const body =
        values && mode === 'new'
          ? { fullName: String(values.get('fullName') ?? ''), password }
          : {};
      const { response, error } = await apiClient.POST('/api/v1/auth/invitations/{token}/accept', {
        params,
        body,
      });
      checkResponse(response, error);
    },
    onSuccess: () => {
      cache.clear();
      router.replace('/app');
    },
  });
  const busy = accept.isPending;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!hydrated || busy) return;
    void runSubmit(() => accept.mutateAsync(new FormData(event.currentTarget)));
  }

  return (
    <>
      <h1 id="auth-title">Accept invitation</h1>
      {preview.isPending && <LoadingSkeleton label="Loading invitation…" rows={2} />}
      {preview.isError && (
        <p role="alert" className="text-destructive">
          This invitation is unavailable.
        </p>
      )}
      {preview.data && (
        <>
          <dl className="rounded-lg bg-muted p-3 sm:grid-cols-2">
            <div>
              <dt>Organization</dt>
              <dd>{preview.data.organizationName}</dd>
            </div>
            <div>
              <dt>Role</dt>
              <dd>{preview.data.role.replaceAll('_', ' ')}</dd>
            </div>
            {preview.data.branchName && (
              <div>
                <dt>Branch</dt>
                <dd>{preview.data.branchName}</dd>
              </div>
            )}
            <div>
              <dt>Invited email</dt>
              <dd>{preview.data.email}</dd>
            </div>
          </dl>
          <form
            key={mode}
            className="grid min-w-0 gap-4"
            method="post"
            onSubmit={submit}
            aria-busy={busy}
          >
            {mode === 'new' ? (
              <FormField label="Full name">
                {(props) => (
                  <Input {...props} name="fullName" autoComplete="name" maxLength={200} required />
                )}
              </FormField>
            ) : (
              <FormField label="Email">
                {(props) => (
                  <Input
                    {...props}
                    type="email"
                    name="email"
                    autoComplete="username"
                    value={preview.data.email}
                    readOnly
                  />
                )}
              </FormField>
            )}
            <FormField
              label={mode === 'new' ? 'New password' : 'Password'}
              hint={mode === 'new' ? 'Use a unique password with 12 to 128 characters.' : undefined}
            >
              {(props) => (
                <Input
                  {...props}
                  type="password"
                  name="password"
                  autoComplete={mode === 'new' ? 'new-password' : 'current-password'}
                  required
                />
              )}
            </FormField>
            {accept.isError && (
              <p role="alert" className="text-destructive">
                {displayError(accept.error)}
              </p>
            )}
            <Button className="min-h-11" type="submit" disabled={!hydrated || busy}>
              {mode === 'new' ? 'Create account and accept' : 'Sign in and accept'}
            </Button>
          </form>
          <div className="grid gap-2.5">
            <Button
              type="button"
              tone="quiet"
              className="min-h-11"
              disabled={busy}
              onClick={() => {
                setMode(mode === 'new' ? 'existing' : 'new');
                accept.reset();
              }}
            >
              {mode === 'new' ? 'I already have an account' : 'I need to create an account'}
            </Button>
            {mode === 'existing' && (
              <Button
                type="button"
                tone="quiet"
                className="min-h-11"
                disabled={!hydrated || busy}
                onClick={() => void runSubmit(() => accept.mutateAsync(undefined))}
              >
                Accept with my current session
              </Button>
            )}
          </div>
        </>
      )}
      <Link href="/login">Back to sign in</Link>
    </>
  );
}
