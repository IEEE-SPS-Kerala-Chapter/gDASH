import { seesAll, seesBudget, type FinAccess } from "@/lib/finance";

/**
 * The tabs of the Finance screen (/dashboard/finance), by the caller's
 * Finance access (my_fin_access()). This only decides what the tab bar
 * shows: every page and server action checks again, and so does the
 * database (RLS and the fin_* functions).
 */
type FinanceTab = { href: string; label: string; exact?: boolean; show: (a: FinAccess) => boolean };

export const FINANCE_TABS: FinanceTab[] = [
  { href: "/dashboard/finance", label: "Overview", exact: true, show: () => true },
  { href: "/dashboard/finance/approvals", label: "Approvals", show: (a) => Boolean(a.owner) },
  { href: "/dashboard/finance/advances", label: "Cash advances", show: (a) => a.requester || seesAll(a) },
  { href: "/dashboard/finance/bills", label: "Vendor bills", show: (a) => a.requester || seesAll(a) },
  { href: "/dashboard/finance/vendors", label: "Vendors", show: (a) => seesAll(a) },
  { href: "/dashboard/finance/budget", label: "Budget", show: (a) => seesBudget(a) },
  { href: "/dashboard/finance/reports", label: "Reports", show: (a) => a.requester || seesBudget(a) },
  { href: "/dashboard/finance/funds", label: "Funds received", show: (a) => a.super_admin },
  { href: "/dashboard/finance/settings", label: "Settings", show: (a) => a.super_admin || a.admin },
];

export function visibleFinanceTabs(a: FinAccess) {
  return FINANCE_TABS.filter((t) => t.show(a)).map(({ href, label, exact }) => ({ href, label, exact }));
}
