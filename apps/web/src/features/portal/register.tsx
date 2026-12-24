'use client';
import { optionalPhoneInput } from '@clinik/shared';
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useMe } from '@/features/m1/session';
import { useHydrated } from '@/components/auth/use-hydrated';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import {
  Heading,
  LoadError,
  Notice,
  ReadError,
  textField,
  useSingleFlightSubmit,
} from '@/features/m1/ui';
import { apiClient } from '@/lib/api-client/client';
import { problemMessage, resourceData } from '@/lib/api-client/problems';
import { linkStyle, useDirectory } from './common';

export function Register({ slug }: { slug: string }) {
  const clinic = useDirectory(slug);
  const hydrated = useHydrated();
  const account = useMe();
  const signedIn = account.data?.user.emailVerifiedAt ? account.data.user : undefined;
  const [phoneError, setPhoneError] = useState<string>();
  const run = useSingleFlightSubmit();
  const register = useMutation({
    gcTime: 0,
    mutationFn: async (data: FormData) =>
      resourceData(
        await apiClient.POST('/api/v1/portal/orgs/{slug}/register', {
          params: { path: { slug } },
          body: {
            firstName: textField(data, 'firstName'),
            lastName: textField(data, 'lastName'),
            dateOfBirth: textField(data, 'dateOfBirth'),
            phone: textField(data, 'phone') || undefined,
            email: textField(data, 'email'),
            ...(signedIn ? {} : { password: String(data.get('password')) }),
          },
        }),
      ),
  });
  return (
    <main className="mx-auto grid max-w-lg gap-4 px-4 py-8">
      <Card className="grid gap-3 wrap-anywhere sm:p-8">
        <p className="m-0 font-semibold text-primary">Clinik OS · Patient portal</p>
        <Heading title="Register for care" />
        {(clinic.isPending || account.isPending) && (
          <LoadingSkeleton label="Loading clinic" rows={3} />
        )}
        {clinic.error && <ReadError error={clinic.error} />}
        {clinic.data && !account.isPending && (
          <>
            <h2 className="text-lg font-semibold">{clinic.data.name}</h2>
            <p className="m-0">Your details will be confirmed at your first visit.</p>
            {register.isSuccess ? (
              signedIn ? (
                <Notice>Registration received. Open the portal to choose your clinic.</Notice>
              ) : (
                <>
                  <Notice>
                    Check your email for next steps. Verify your email before signing in. If you
                    already have an account, sign in or reset your password. If the link is missing
                    or expired, register again with your chosen password.
                  </Notice>
                  <Button tone="quiet" onClick={() => register.reset()}>
                    Request a new link
                  </Button>
                </>
              )
            ) : (
              <form
                className="grid gap-4"
                method="post"
                autoComplete="off"
                onSubmit={(event) => {
                  event.preventDefault();
                  const data = new FormData(event.currentTarget);
                  const phone = optionalPhoneInput.safeParse(textField(data, 'phone'));
                  if (!phone.success) {
                    register.reset();
                    setPhoneError(problemMessage({ code: 'INVALID_PATIENT_PHONE' }));
                    return;
                  }
                  data.set('phone', phone.data ?? '');
                  void run(() => register.mutateAsync(data));
                }}
              >
                <fieldset
                  disabled={!hydrated || register.isPending}
                  className="m-0 grid min-w-0 gap-3 border-0 p-0"
                >
                  {(
                    [
                      ['First name', 'firstName', 'text'],
                      ['Last name', 'lastName', 'text'],
                      ['Date of birth', 'dateOfBirth', 'date'],
                      ['Email', 'email', 'email'],
                      ['Phone with country code (optional)', 'phone', 'tel'],
                      ['Password (at least 12 characters)', 'password', 'password'],
                    ] as const
                  )
                    .filter(([, name]) => !signedIn || name !== 'password')
                    .map(([label, name, type]) => (
                      <FormField
                        key={name}
                        label={label}
                        error={name === 'phone' ? phoneError : undefined}
                      >
                        {(props) => (
                          <Input
                            {...props}
                            type={type}
                            name={name}
                            readOnly={name === 'email' && !!signedIn}
                            defaultValue={name === 'email' ? signedIn?.email : undefined}
                            required={name !== 'phone'}
                            minLength={type === 'password' ? 12 : undefined}
                            maxLength={type === 'text' ? 100 : undefined}
                            autoComplete={type === 'password' ? 'new-password' : 'off'}
                            placeholder={type === 'tel' ? '+91 98000 00000' : undefined}
                            onChange={name === 'phone' ? () => setPhoneError(undefined) : undefined}
                          />
                        )}
                      </FormField>
                    ))}
                  {register.error && <LoadError error={register.error} />}
                  <Button type="submit">{register.isPending ? 'Registering…' : 'Register'}</Button>
                </fieldset>
              </form>
            )}
          </>
        )}
        <a className={linkStyle} href={signedIn ? '/portal' : '/login'}>
          {signedIn ? 'Open portal' : 'Sign in'}
        </a>
      </Card>
    </main>
  );
}
