import { redirect } from "next/navigation";
import { getMyProfile } from "@/app/actions/profile";
import { OpsTabBar } from "@/components/ops/tab-bar";
import { PageHeading } from "@/components/admin/ui";
import { isFinanceRole } from "@/lib/roles";
import { FINANCE_TABS } from "@/lib/finance-tabs";

// The Finance screen: Finance Members, admins and the super-admin. Each
// page checks access again, and so does the database (is_finance()).
export default async function FinanceLayout({ children }: { children: React.ReactNode }) {
  const profile = await getMyProfile();
  if (!profile || !isFinanceRole(profile.role)) redirect("/dashboard");

  return (
    <div className="flex flex-col gap-4">
      <PageHeading title="Finance" subtitle="Spending against the approved budget: every bill approved, documented and paid here." />
      <OpsTabBar tabs={FINANCE_TABS.map((t) => ({ href: t.href, label: t.label, exact: "exact" in t ? t.exact : false }))} label="Finance" />
      <div className="flex flex-col gap-4">{children}</div>
    </div>
  );
}
