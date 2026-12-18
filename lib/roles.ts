/** Display labels for profiles.role, shared across the admin/judge/super-admin UI. */
export const ROLE_LABELS: Record<string, string> = {
  super_admin: "Super Admin",
  admin: "Admin",
  judge: "Judge",
  volunteer: "Volunteer",
  finance: "Finance Member",
};

export function roleLabel(role: string): string {
  return ROLE_LABELS[role] ?? role;
}

/** Display order when a person holds several roles. */
const ROLE_ORDER = ["super_admin", "admin", "finance", "judge", "volunteer"];

export function sortRoles(roles: readonly string[]): string[] {
  return [...roles].sort((a, b) => ROLE_ORDER.indexOf(a) - ROLE_ORDER.indexOf(b));
}

/** Roles the super-admin can give to a staff account (never super_admin). */
export const ASSIGNABLE_ROLES = ["admin", "judge", "volunteer", "finance"] as const;

/** Every role that signs in to the staff dashboard. */
export const STAFF_ROLES: readonly string[] = ["admin", "judge", "volunteer", "super_admin", "finance"];

export function isStaffRole(role: string | null | undefined): boolean {
  return Boolean(role && STAFF_ROLES.includes(role));
}

/** Roles with admin-level access to team/registration management (everything but scoring). */
export const ADMIN_LEVEL_ROLES = ["admin", "super_admin"];

export function isAdminLevelRole(role: string): boolean {
  return ADMIN_LEVEL_ROLES.includes(role);
}

/**
 * Roles that get the Finance area (budget, bills, payments). Mirrors
 * is_finance() in supabase/migrations/20261218000000_finance.sql.
 */
export const FINANCE_ROLES: readonly string[] = ["finance", "admin", "super_admin"];

export function isFinanceRole(role: string | null | undefined): boolean {
  return Boolean(role && FINANCE_ROLES.includes(role));
}
