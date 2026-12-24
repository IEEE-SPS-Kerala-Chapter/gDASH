import { redirect } from "next/navigation";
import { getFinAccess } from "@/app/actions/finance";
import { OpsTabBar } from "@/components/ops/tab-bar";
import { PageHeading } from "@/components/admin/ui";
import { visibleFinanceTabs } from "@/lib/finance-tabs";

// Finance: open to anyone given Finance access, the Budget Owner, admins
// (to grant access) and the Super Admin. Each page checks again, and so
// does the database.
export default async function FinanceLayout({ children }: { children: React.ReactNode }) {
  const access = await getFinAccess();
  if (!access) redirect("/dashboard");

  return (
    <div className="flex flex-col gap-4">
      <PageHeading title="Finance" subtitle="Cash advances, vendor bills and the approved budget: requested, approved, paid and accounted for here." />
      <OpsTabBar tabs={visibleFinanceTabs(access)} label="Finance" />
      <div className="flex flex-col gap-4">{children}</div>
    </div>
  );
}
