'use client';

import { useClinic } from './shell';

/** The scope of a list's rows: the signed-in user, the clinic and any narrower owner. */
export function useRowScope(...ids: string[]) {
  const { membership, user } = useClinic();
  return [user.id, membership.organizationId, ...ids].join('/');
}
