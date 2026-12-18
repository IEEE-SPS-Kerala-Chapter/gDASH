import { getVendors } from "@/app/actions/finance";
import { VendorsView } from "@/components/finance/vendors";

export default async function FinanceVendorsPage() {
  const data = await getVendors();
  if (!data.success) return <p className="text-ignite-danger">{data.error}</p>;
  return <VendorsView vendors={data.vendors} />;
}
