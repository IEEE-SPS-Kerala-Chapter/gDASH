import { getDashboard } from "@/app/actions/finance-reports";
import { FinanceDashboard } from "@/components/finance/dashboard";

export default async function FinanceOverviewPage() {
  const data = await getDashboard();
  if (!data.success) return <p className="text-ignite-danger">{data.error}</p>;
  return <FinanceDashboard data={data} />;
}
