'use client';

import { Component, type ReactNode } from 'react';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { isAccessLost } from '@/lib/api-client/problems';
import { cn } from '@/lib/utils';
import { ReadError } from './ui';

type QueryState = {
  isPending: boolean;
  isError: boolean;
  fetchStatus: string;
  error: unknown;
  failureReason: unknown;
  isFetchNextPageError?: boolean;
};
type Props = {
  /** Whose rows these are: user, clinic and any patient or doctor. Rows never cross scopes. */
  scope: string;
  queries: readonly QueryState[];
  /** Read out while rows load, with or without old rows on screen. */
  loading: string;
  /** Rows of the skeleton. */
  rows?: number;
  className?: string;
  /** The rows, or a falsy value until they have loaded. */
  children: ReactNode;
};
type State = { kept: { scope: string; rows: ReactNode } | null; busy: boolean };

/** True from the first refusal, before a retry has finished. */
export const accessLost = ({ error, failureReason }: Pick<QueryState, 'error' | 'failureReason'>) =>
  isAccessLost(error) || isAccessLost(failureReason);
const isLoading = ({ isPending, fetchStatus }: QueryState) => isPending && fetchStatus !== 'idle';

/**
 * Keeps the last rows on screen, dimmed and out of reach, while a changed filter, date, tab or
 * branch loads new ones. What it keeps is the rendered rows of this one mounted list, so nothing
 * outlives the page. Another scope, a 401, 403 or 404, and any failed read drop them at once.
 */
export class KeptRows extends Component<Props, State> {
  override state: State = { kept: null, busy: false };

  static getDerivedStateFromProps({ scope, queries, children }: Props, { kept }: State): State {
    if (queries.some(accessLost)) return { kept: null, busy: false };
    if (children) return { kept: { scope, rows: children }, busy: false };
    const keep = kept?.scope === scope && queries.some(isLoading);
    return { kept: keep ? kept : null, busy: keep };
  }

  override render() {
    const { queries, loading, rows, className } = this.props;
    const { kept, busy } = this.state;
    const failed = queries.find(
      (query) => query.isError && (!query.isFetchNextPageError || accessLost(query)),
    );
    return (
      <>
        {failed && <ReadError error={failed.error} />}
        {kept ? (
          <div aria-busy={busy} className="relative min-w-0">
            {busy && (
              <span role="status" className="sr-only">
                {loading}
              </span>
            )}
            <div inert={busy} className={cn('min-w-0', className, busy && 'opacity-50')}>
              {kept.rows}
            </div>
          </div>
        ) : (
          queries.some(isLoading) && <LoadingSkeleton label={loading} rows={rows} />
        )}
      </>
    );
  }
}
