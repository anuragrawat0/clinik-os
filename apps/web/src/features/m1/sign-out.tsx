'use client';

import { useLogout } from './session';
import { Confirm } from './ui';

/** Asks before a sign-out that a person selects. An ended session signs out without asking. */
export function SignOutDialog({ onClose }: { onClose: () => void }) {
  const logout = useLogout();
  return (
    <Confirm
      title="Sign out?"
      message="You will need to sign in again to continue."
      submit="Sign out"
      tone="primary"
      onClose={onClose}
      action={() => logout.mutateAsync()}
    />
  );
}
