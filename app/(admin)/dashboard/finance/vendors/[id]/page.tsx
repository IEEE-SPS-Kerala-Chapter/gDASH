import { getVendor } from "@/app/actions/finance-bills";
import { VendorDetailView } from "@/components/finance/vendors";

export default async function VendorPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const res = await getVendor(id);
  if (!res.success) return <p className="text-ignite-danger">{res.error}</p>;
  return <VendorDetailView data={res} />;
}
