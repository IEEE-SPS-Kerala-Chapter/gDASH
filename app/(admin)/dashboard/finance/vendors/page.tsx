import { listVendors } from "@/app/actions/finance-bills";
import { VendorList } from "@/components/finance/vendors";

export default async function VendorsPage() {
  const res = await listVendors();
  if (!res.success) return <p className="text-ignite-danger">{res.error}</p>;
  return <VendorList vendors={res.vendors} access={res.access} />;
}
