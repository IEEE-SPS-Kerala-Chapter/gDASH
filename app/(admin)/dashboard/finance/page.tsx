import { getFinanceOverview } from "@/app/actions/finance";
import { FinanceOverviewView } from "@/components/finance/overview";

export default async function FinanceOverviewPage() {
  const data = await getFinanceOverview();
  if (!data.success) return <p className="text-ignite-danger">{data.error}</p>;
  return <FinanceOverviewView data={data} />;
}
