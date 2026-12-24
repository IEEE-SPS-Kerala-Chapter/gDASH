import { getBill } from "@/app/actions/finance-bills";
import { BillDetailView } from "@/components/finance/bill-detail";

export default async function BillPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const res = await getBill(id);
  if (!res.success) return <p className="text-ignite-danger">{res.error}</p>;
  return <BillDetailView data={res} />;
}
