import { EventEmitter } from 'node:events';
import type { Response } from 'express';
import { describe, expect, it } from 'vitest';
import type { TenantTransaction } from '../../src/core/db/transaction-context';
import { DomainEventBus } from '../../src/core/events';
import { TenantWork } from '../../src/core/tenancy-context/request-transaction';

const event = {
  orgId: 'organization',
  userId: 'member',
  before: [],
  after: [{ role: 'doctor', branchId: 'branch' }],
} as const;

describe('transactional domain events', () => {
  it('awaits handlers in the caller transaction and rolls request work back when a handler throws', async () => {
    const bus = new DomainEventBus();
    const pending: string[] = [];
    const committed: string[] = [];
    const tx = { write: (value: string) => pending.push(value) } as unknown as TenantTransaction;
    const response = new EventEmitter() as unknown as Response;
    const failure = new Error('Synthetic project handler failure');
    bus.subscribe('staff.role_changed', async (payload, context) => {
      expect(context.tx).toBe(tx);
      expect(payload).toBe(event);
      await Promise.resolve();
      pending.push('handler row');
    });
    bus.subscribe('staff.role_changed', () => {
      expect(pending).toEqual(['request row', 'handler row']);
      throw failure;
    });
    const work = new TenantWork(response, async (publish) => {
      try {
        const result = await publish({ tx, orgId: event.orgId, userId: event.userId, roles: [] });
        committed.push(...pending);
        return result;
      } finally {
        pending.length = 0;
      }
    });
    const operation = await work.operation;
    await expect(
      work.finish(async () => {
        pending.push('request row');
        await bus.emit('staff.role_changed', event, { tx: operation.tx, actorUserId: 'actor' });
      }),
    ).rejects.toBe(failure);
    expect(committed).toEqual([]);
  });
});
