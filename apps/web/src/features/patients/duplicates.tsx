'use client';

import Link from 'next/link';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { LoadMore, ReadError } from '@/features/m1/ui';
import { usePossibleDuplicates, type DuplicateMatch } from './patient-data';
import { patientHref, patientName, RegistryBadge } from './search';

export function DuplicateMatches({
  matches,
  clinic,
  registration = false,
}: {
  matches: readonly DuplicateMatch[];
  clinic: string;
  registration?: boolean;
}) {
  if (matches.length === 0)
    return <p className="text-sm text-muted-foreground">No possible duplicates.</p>;
  return (
    <ul className="m-0 list-none divide-y divide-border p-0 text-sm">
      {matches.map((match) => (
        <li className="grid gap-1 py-3 wrap-anywhere" key={match.id}>
          <div>
            <strong>{patientName(match)}</strong> <RegistryBadge value={match.status} />
          </div>
          <p className="m-0 text-muted-foreground">
            {match.mrn} · <time dateTime={match.dateOfBirth}>{match.dateOfBirth}</time>
          </p>
          <p className="m-0">Matches on {match.reasons.join(', ')}.</p>
          <Link
            className="justify-self-start font-semibold text-primary underline underline-offset-4"
            href={patientHref(clinic, match.id)}
            prefetch={false}
            aria-label={`${registration ? 'Open existing' : 'Open profile'} ${match.mrn}`}
          >
            {registration ? 'Open existing' : 'Open profile'}
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function DuplicatePanel({
  clinic,
  query,
}: {
  clinic: string;
  query: ReturnType<typeof usePossibleDuplicates>;
}) {
  if (query.isPending) return <LoadingSkeleton label="Loading possible duplicates." rows={2} />;
  if (query.isError && !query.isFetchNextPageError) return <ReadError error={query.error} />;
  const matches = query.data?.pages.flatMap(({ items }) => items) ?? [];
  return (
    <>
      {(query.isSuccess || matches.length > 0) && (
        <DuplicateMatches matches={matches} clinic={clinic} />
      )}
      {query.hasNextPage && (
        <LoadMore
          load={() => void query.fetchNextPage()}
          busy={query.isFetching}
          error={query.isFetchNextPageError ? query.error : null}
        />
      )}
    </>
  );
}
