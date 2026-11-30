import { staffRoles, type StaffRole } from '@clinik/shared';

const names = new Intl.Collator('en');

export function orderStaffRoles<T extends { role: StaffRole; branchId: string | null }>(
  roles: readonly T[],
  branchNames: ReadonlyMap<string, string>,
): T[] {
  return [...roles].sort((a, b) => {
    const aId = a.branchId ?? '';
    const bId = b.branchId ?? '';
    return (
      staffRoles.indexOf(a.role) - staffRoles.indexOf(b.role) ||
      names.compare(branchNames.get(aId) ?? '', branchNames.get(bId) ?? '') ||
      names.compare(aId, bId)
    );
  });
}
