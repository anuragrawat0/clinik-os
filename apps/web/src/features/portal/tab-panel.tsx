'use client';

import {
  createContext,
  useCallback,
  useContext,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { accessLost } from '@/features/m1/kept-rows';
import { cn } from '@/lib/utils';

type Load = 'loading' | 'refused' | 'done';
const ReportLoad = createContext<((id: string, load: Load) => void) | null>(null);

/** Tells the tab around it whether this read still has to finish before the tab can show. */
export function useReportLoad(query: {
  isPending: boolean;
  error: unknown;
  failureReason: unknown;
}) {
  const report = useContext(ReportLoad);
  const id = useId();
  const load = accessLost(query) ? 'refused' : query.isPending ? 'loading' : 'done';
  useLayoutEffect(() => {
    report?.(id, load);
    return () => report?.(id, 'done');
  }, [id, load, report]);
}

/**
 * One tab of the portal. While the next tab loads out of sight (`arriving`), the last one stays
 * dimmed and out of reach (`leaving`). A 401, 403 or 404 shows the next tab at once.
 */
export function TabPanel({
  state,
  onReady,
  children,
}: {
  state: 'current' | 'arriving' | 'leaving';
  onReady: () => void;
  children: ReactNode;
}) {
  const loads = useRef(new Map<string, Load>());
  const [, recheck] = useState(0);
  const report = useCallback((id: string, load: Load) => {
    if (load === 'done') loads.current.delete(id);
    else loads.current.set(id, load);
    recheck((count) => count + 1);
  }, []);
  // The reads inside report first, so this also sees them on the first render.
  useLayoutEffect(() => {
    const open = [...loads.current.values()];
    if (state === 'arriving' && (!open.length || open.includes('refused'))) onReady();
  });
  return (
    <div
      inert={state !== 'current'}
      className={cn(
        'grid grid-cols-[minmax(0,1fr)] content-start gap-3',
        state === 'arriving' && 'hidden',
        state === 'leaving' && 'opacity-50',
      )}
    >
      <ReportLoad.Provider value={report}>{children}</ReportLoad.Provider>
    </div>
  );
}
