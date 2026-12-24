'use client';

import Link from 'next/link';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { rowLink } from '@/components/ui/table';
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
    <ul className="divide-y divide-border">
      {matches.map((match) => (
        <li className="grid gap-1 pt-3 pb-1 wrap-anywhere" key={match.id}>
          <div>
            <strong>{patientName(match)}</strong> <RegistryBadge value={match.status} />
          </div>
          <p className="m-0 text-muted-foreground">
            {match.mrn} · <time dateTime={match.dateOfBirth}>{match.dateOfBirth}</time>
          </p>
          <p className="m-0">Matches on {match.reasons.join(', ')}.</p>
          <Link
            className={`${rowLink} justify-self-start`}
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
