/** Display labels for profiles.role, shared across the admin/judge/super-admin UI. */
export const ROLE_LABELS: Record<string, string> = {
  super_admin: "Super Admin",
  admin: "Admin",
  judge: "Judge",
  volunteer: "Volunteer",
};

export function roleLabel(role: string): string {
  return ROLE_LABELS[role] ?? role;
}

/** Display order when a person holds several roles. */
const ROLE_ORDER = ["super_admin", "admin", "judge", "volunteer"];

export function sortRoles(roles: readonly string[]): string[] {
  return [...roles].sort((a, b) => ROLE_ORDER.indexOf(a) - ROLE_ORDER.indexOf(b));
}

/** Roles the super-admin can give to a staff account (never super_admin). */
export const ASSIGNABLE_ROLES = ["admin", "judge", "volunteer"] as const;

/** Every role that signs in to the staff dashboard. */
export const STAFF_ROLES: readonly string[] = ["admin", "judge", "volunteer", "super_admin"];

export function isStaffRole(role: string | null | undefined): boolean {
  return Boolean(role && STAFF_ROLES.includes(role));
}

/** Roles with admin-level access to team/registration management (everything but scoring). */
export const ADMIN_LEVEL_ROLES = ["admin", "super_admin"];

export function isAdminLevelRole(role: string): boolean {
  return ADMIN_LEVEL_ROLES.includes(role);
}

// Finance is not a role: access to it is granted per person (fin_access,
// plus the Budget Owner set in Finance → Settings). See lib/finance.ts and
// supabase/migrations/20261224000000_finance_srs.sql.
