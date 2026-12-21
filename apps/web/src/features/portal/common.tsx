'use client';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { ReadError } from '@/features/m1/ui';
import { apiClient } from '@/lib/api-client/client';
import { resourceData } from '@/lib/api-client/problems';
import type { components } from '@/lib/api-client/schema';

export type Schema = components['schemas'];
export type Profile = Schema['LinkedProfileDto'];
export const linkStyle = 'font-semibold text-primary underline underline-offset-4';
export const options = { gcTime: 0, retry: false, refetchOnWindowFocus: false } as const;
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
  children,
}: {
  query: { data?: T[]; error: unknown; isPending: boolean };
  empty: string;
  children: (rows: T[]) => ReactNode;
}) {
  if (query.isPending) return <LoadingSkeleton label="Loading" rows={2} />;
  if (query.error) return <ReadError error={query.error} />;
  return query.data?.length ? (
    <>{children(query.data)}</>
  ) : (
    <p className="m-0 text-muted-foreground">{empty}</p>
  );
}
