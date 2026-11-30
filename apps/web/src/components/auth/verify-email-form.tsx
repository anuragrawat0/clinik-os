'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { apiClient } from '@/lib/api-client/client';
import { problemMessage } from '@/lib/api-client/problems';
import { useSingleFlightSubmit } from '@/lib/use-single-flight-submit';

export function VerifyEmailForm({ token }: { token?: string }) {
  const [status, setStatus] = useState<'ready' | 'busy' | 'complete' | 'failed'>('ready');
  const runSubmit = useSingleFlightSubmit();

  async function verify() {
    if (!token) return;
    setStatus('busy');
    try {
      const { response } = await apiClient.POST('/api/v1/auth/email/verify', { body: { token } });
      setStatus(response.ok ? 'complete' : 'failed');
    } catch {
      setStatus('failed');
    }
  }

  return (
    <>
      <h1 id="auth-title">Verify email</h1>
      {!token && (
        <p className="text-destructive" role="alert">
          This verification link is unavailable.
        </p>
      )}
      {status === 'complete' && <p role="status">Your email is verified.</p>}
      {status === 'failed' && (
        <p className="text-destructive" role="alert">
          {problemMessage(undefined, 'Unable to verify your email. Check the link and try again.')}
        </p>
      )}
      {token && status !== 'complete' && (
        <Button
          className="min-h-11"
          type="button"
          onClick={() => void runSubmit(verify)}
          disabled={status === 'busy'}
        >
          Verify email
        </Button>
      )}
      <Link href="/login">Back to sign in</Link>
    </>
  );
}
