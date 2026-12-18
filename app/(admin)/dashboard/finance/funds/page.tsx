import { getFunds } from "@/app/actions/finance";
import { FundsView } from "@/components/finance/funds";

export default async function FinanceFundsPage() {
  const data = await getFunds();
  if (!data.success) return <p className="text-ignite-danger">{data.error}</p>;
  return <FundsView data={data} />;
}
