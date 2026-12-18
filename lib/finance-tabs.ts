/**
 * The tabs of the Finance screen (/dashboard/finance). Only finance-level
 * roles (lib/roles.ts FINANCE_ROLES) open it. Like lib/ops-tabs.ts, this
 * only decides what the tab bar shows: every page and server action checks
 * the caller again, and the database (is_finance()) after that.
 */
export const FINANCE_TABS = [
  { href: "/dashboard/finance", label: "Overview", exact: true },
  { href: "/dashboard/finance/approvals", label: "Approvals" },
  { href: "/dashboard/finance/bills", label: "Bills & requests" },
  { href: "/dashboard/finance/payments", label: "Payments" },
  { href: "/dashboard/finance/budget", label: "Budget" },
  { href: "/dashboard/finance/advances", label: "Cash advances" },
  { href: "/dashboard/finance/funds", label: "Funds received" },
  { href: "/dashboard/finance/vendors", label: "Vendors" },
  { href: "/dashboard/finance/reports", label: "Reports" },
] as const;
