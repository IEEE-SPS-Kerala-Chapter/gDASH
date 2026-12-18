import { isAdminLevelRole } from "@/lib/roles";

/**
 * The tabs inside the Operations screen (/dashboard/ops). Every ground-ops
 * feature lives here instead of the sidebar, which keeps a single
 * "Operations" entry.
 *
 * `show` only decides what appears in the tab bar. It is NOT access
 * control: every ops page and server action checks the caller again, and
 * the database checks again after that.
 */

export type OpsContext = {
  role: string;
  /** Slugs of the committees the user belongs to (committees.slug). */
  committees: string[];
};

export type OpsTab = {
  key: string;
  href: string;
  label: string;
  show: (ctx: OpsContext) => boolean;
};

const STAFF_ROLES = ["volunteer", "judge", "admin", "super_admin", "finance"];
const SCANNER_ROLES = ["volunteer", "admin", "super_admin"];

export const OPS_TABS: OpsTab[] = [
  { key: "my-shift", href: "/dashboard/ops/my-shift", label: "My shift", show: (c) => STAFF_ROLES.includes(c.role) },
  // Requests and bills for any staff member (Finance → see lib/finance-tabs.ts).
  { key: "claims", href: "/dashboard/ops/claims", label: "My claims", show: (c) => STAFF_ROLES.includes(c.role) },
  { key: "scan", href: "/dashboard/ops/scan", label: "Scan", show: (c) => SCANNER_ROLES.includes(c.role) },
  { key: "attendance", href: "/dashboard/ops/attendance", label: "Attendance", show: (c) => SCANNER_ROLES.includes(c.role) },
  { key: "check-in-setup", href: "/dashboard/ops/check-in-setup", label: "Check-in setup", show: (c) => isAdminLevelRole(c.role) },
  { key: "committees", href: "/dashboard/ops/committees", label: "Committees & shifts", show: (c) => isAdminLevelRole(c.role) },
  { key: "alerts", href: "/dashboard/ops/alerts", label: "Alerts", show: (c) => isAdminLevelRole(c.role) },
];

export function visibleOpsTabs(ctx: OpsContext): OpsTab[] {
  return OPS_TABS.filter((t) => t.show(ctx));
}

/** Who may open the Operations screen at all. */
export function canOpenOps(role: string | undefined | null): boolean {
  return Boolean(role && STAFF_ROLES.includes(role));
}
