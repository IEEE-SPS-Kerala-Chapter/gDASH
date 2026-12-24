import { getPickLists } from "@/app/actions/finance";
import { getBill } from "@/app/actions/finance-bills";
import { BillForm } from "@/components/finance/bill-form";

export default async function EditBillPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const [res, picks] = await Promise.all([getBill(id), getPickLists()]);
  if (!res.success) return <p className="text-ignite-danger">{res.error}</p>;
  if (!res.isMine || !["draft", "returned"].includes(res.bill.approval_status) || !picks.success) {
    return <p className="text-ignite-danger">This bill can&apos;t be edited now.</p>;
  }
  return (
    <BillForm
      id={id}
      initial={res.bill as never}
      hasInvoice={res.files.some((f) => f.kind === "invoice" && !f.removed_at)}
      lines={picks.lines}
      vendors={picks.vendors}
      committees={picks.committees}
      homeState={picks.homeState}
    />
  );
}
