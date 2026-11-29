'use client';

import Link from 'next/link';
import { LoadError, LoadMore, Notice } from '@/features/m1/ui';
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
  if (matches.length === 0) return <p className="m1-empty">No possible duplicates.</p>;
  return (
    <ul className="registry-matches">
      {matches.map((match) => (
        <li key={match.id}>
          <div>
            <strong>{patientName(match)}</strong> <RegistryBadge value={match.status} />
          </div>
          <p>
            {match.mrn} · <time dateTime={match.dateOfBirth}>{match.dateOfBirth}</time>
          </p>
          <p>Matches on {match.reasons.join(', ')}</p>
          <Link
            className="m1-back"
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
  if (query.isPending) return <Notice>Loading possible duplicates…</Notice>;
  if (query.isError && !query.isFetchNextPageError) return <LoadError error={query.error} />;
  return (
    <>
      <DuplicateMatches
        matches={query.data?.pages.flatMap(({ items }) => items) ?? []}
        clinic={clinic}
      />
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
