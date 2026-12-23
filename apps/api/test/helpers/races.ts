import type { Pool } from 'pg';

/**
 * Forces the order of two overlapping operations. An outside session holds the lock while `first`
 * and then `second` start. Each either queues on the lock or finishes before the next step.
 * PostgreSQL grants a contended lock in arrival order, so `first` proceeds first after the release.
 */
export async function forceOrder<A, B>(
  pool: Pool,
  lock: { text: string; values?: unknown[] },
  first: () => PromiseLike<A>,
  second: () => PromiseLike<B>,
): Promise<[A, B]> {
  const holder = await pool.connect();
  const started: Promise<unknown>[] = [];
  async function start<T>(operation: () => PromiseLike<T>) {
    let settled = false;
    const result = Promise.resolve(operation()).finally(() => (settled = true));
    started.push(result);
    // The caller awaits the result below. Avoid an unhandled rejection while polling.
    result.catch(() => undefined);
    const deadline = Date.now() + 10_000;
    while (!settled) {
      const { rows } = await pool.query<{ waiting: number }>(
        "select count(*)::int as waiting from pg_stat_activity where datname=current_database() and wait_event_type='Lock'",
      );
      if (rows[0]!.waiting >= started.length) break;
      if (Date.now() > deadline) throw new Error('The operation neither queued nor finished.');
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return { result };
  }
  try {
    await holder.query('begin');
    await holder.query(lock.text, lock.values);
    const a = await start(first);
    const b = await start(second);
    await holder.query('commit');
    return [await a.result, await b.result];
  } finally {
    // A rollback after the commit is a no-op with a server warning.
    await holder.query('rollback');
    holder.release();
    await Promise.allSettled(started);
  }
}
