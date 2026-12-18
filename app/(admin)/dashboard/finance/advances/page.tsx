import { getAdvances } from "@/app/actions/finance";
import { AdvancesView } from "@/components/finance/advances";

export default async function FinanceAdvancesPage() {
  const data = await getAdvances();
  if (!data.success) return <p className="text-ignite-danger">{data.error}</p>;
  return <AdvancesView data={data} />;
}
