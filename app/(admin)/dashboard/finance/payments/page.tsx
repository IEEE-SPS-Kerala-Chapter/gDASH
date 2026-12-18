import { getPayables } from "@/app/actions/finance";
import { PaymentsView } from "@/components/finance/payments";

export default async function FinancePaymentsPage() {
  const data = await getPayables();
  if (!data.success) return <p className="text-ignite-danger">{data.error}</p>;
  return <PaymentsView data={data} />;
}
