import {
  canGrant,
  hasScope,
  outranksStaffMember,
  rolePermissions,
  staffRoles,
  type Permission,
  type RoleScope,
  type StaffRole,
} from '@clinik/shared';

const navigation = [
  { path: '', label: 'Dashboard', any: [] },
  { path: '/settings/branches', label: 'Branches', any: ['branch.update', 'branch.manage'] },
  { path: '/settings/members', label: 'Members', any: ['member.list'] },
  { path: '/audit', label: 'Audit log', any: ['audit.read'] },
  { path: '/settings', label: 'Settings', any: ['org.update'] },
] as const satisfies ReadonlyArray<{ path: string; label: string; any: readonly Permission[] }>;

const registryNavigation = [
  { path: '/patients', label: 'Patients', permission: 'patient.demographics' },
  {
    path: '/patients/verification-queue',
    label: 'Verification queue',
    permission: 'patient.verify',
  },
  { path: '/doctors', label: 'Doctors', permission: 'schedule.read' },
  { path: '/calendar', label: 'Calendar', permission: 'appointment.read' },
  { path: '/billing/invoices', label: 'Invoices', permission: 'invoice.read' },
  { path: '/billing/claims', label: 'Claims', permission: 'claims.access' },
  { path: '/billing/services', label: 'Services', permission: 'service_code.read' },
] as const satisfies ReadonlyArray<{
  path: string;
  label: string;
  permission: Permission;
}>;

type MemberRole = { role: StaffRole; branchId?: string | null };

export function hasPermission(roles: readonly RoleScope[], permission: Permission): boolean {
  return roles.some(({ role }) => Boolean(rolePermissions[role][permission]));
}

export function organizationNavigation(roles: readonly RoleScope[]) {
  return navigation.filter(
    ({ any }) => any.length === 0 || any.some((p) => hasPermission(roles, p)),
  );
}

export function hasTodayRole(roles: readonly { role: string }[]) {
  return roles.some(({ role }) => role === 'receptionist' || role === 'doctor');
}

export function clinicLanding(roles: readonly { role: string }[]) {
  return hasTodayRole(roles) &&
    !roles.some(({ role }) => role === 'org_owner' || role === 'org_admin')
    ? '/today'
    : '';
}

export function clinicNavigation(roles: readonly RoleScope[], isPlatformAdmin = false) {
  const links = organizationNavigation(roles);
  if (isPlatformAdmin) return links;
  const registryLinks = registryNavigation.filter(({ permission }) =>
    hasPermission(roles, permission),
  );
  const today = hasTodayRole(roles) ? [{ path: '/today', label: 'Today' } as const] : [];
  return [...links.slice(0, 1), ...today, ...registryLinks, ...links.slice(1)];
}

type ClinicLink = ReturnType<typeof clinicNavigation>[number];
const clinicPaths: readonly string[] = [
  '/settings/branches',
  '/settings/members',
  '/audit',
  '/settings',
];

/** Splits the links for the sidebar without changing their order. Empty groups are left out. */
export function groupNavigation(links: readonly ClinicLink[]) {
  const billing = links.filter(({ path }) => path.startsWith('/billing/'));
  const clinic = links.filter(({ path }) => clinicPaths.includes(path));
  const daily = links.filter((link) => !billing.includes(link) && !clinic.includes(link));
  return [
    { heading: null, links: daily },
    { heading: 'Billing', links: billing },
    { heading: 'Clinic', links: clinic },
  ].filter((group) => group.links.length > 0);
}

export function canManageBranch(
  roles: readonly RoleScope[],
  permission: Permission,
  branchId: string | null,
): boolean {
  return roles.some(({ role, branchId: assigned }) => {
    const scope = rolePermissions[role][permission];
    return (
      hasScope(scope, 'O') || (branchId !== null && assigned === branchId && hasScope(scope, 'B'))
    );
  });
}

export function doctorProfileAccess(
  roles: readonly RoleScope[],
  viewerId: string,
  doctor: { userId: string; isActive: boolean },
) {
  return {
    canEditProfile:
      doctor.isActive &&
      doctor.userId === viewerId &&
      roles.some(({ role }) => hasScope(rolePermissions[role]['doctor.profile.manage'], 'Own')),
    canEditRegistration: canManageBranch(roles, 'doctor.registration.manage', null),
  };
}

export function roleOptions(
  actor: readonly RoleScope[],
  branches: readonly { id: string; status: string }[],
) {
  return staffRoles.flatMap((role) => {
    if (role === 'org_owner') return [];
    const scopes =
      role === 'org_admin'
        ? [null]
        : branches.filter(({ status }) => status === 'active').map(({ id }) => id);
    return scopes
      .filter((branchId) => canGrant(actor, role, branchId))
      .map((branchId) => ({ role, branchId }));
  });
}

export function roleAssignmentHints(assignments: readonly Pick<RoleScope, 'role'>[]): string[] {
  const roles = new Set(assignments.map(({ role }) => role));
  const hints: string[] = [];
  if (
    roles.has('org_admin') &&
    (roles.has('branch_manager') || roles.has('doctor') || roles.has('receptionist'))
  ) {
    hints.push("Organization admin already covers most of this branch role's tasks.");
  }
  if (roles.has('doctor') && roles.has('receptionist')) {
    hints.push('This person can verify patient identity through the receptionist role.');
  }
  return hints;
}

export const roleLabel: Record<StaffRole, string> = {
  org_owner: 'Organization owner',
  org_admin: 'Organization admin',
  branch_manager: 'Branch manager',
  doctor: 'Doctor',
  receptionist: 'Receptionist',
};

export function canEditRoles(
  actor: readonly RoleScope[],
  target: readonly MemberRole[],
  isSelf: boolean,
): boolean {
  if (!hasPermission(actor, 'member.manage')) return false;
  if (isSelf) return target.length > 1 && target.some(({ role }) => role !== 'org_owner');
  return (
    outranksStaffMember(actor, target) &&
    target.every(({ branchId }) => canManageBranch(actor, 'member.manage', branchId ?? null))
  );
}
