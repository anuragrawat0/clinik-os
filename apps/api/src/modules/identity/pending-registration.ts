import { and, eq, isNull } from 'drizzle-orm';
import { authTokens, users } from '../../core/db/schema/m1a';
import type { TenantTransaction } from '../../core/db/transaction-context';

// Match verification's lock order (token before user). A concurrent redemption
// must finish before deciding whether this login is still eligible for replacement.
export async function lockPendingRegistration(tx: TenantTransaction, userId: string) {
  await tx
    .select({ id: authTokens.id })
    .from(authTokens)
    .where(
      and(
        eq(authTokens.userId, userId),
        eq(authTokens.purpose, 'email_verify'),
        isNull(authTokens.consumedAt),
      ),
    )
    .for('update');
  const [pending] = await tx
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        eq(users.id, userId),
        eq(users.status, 'pending'),
        isNull(users.emailVerifiedAt),
        eq(users.isPlatformAdmin, false),
      ),
    )
    .for('no key update');
  return pending;
}
