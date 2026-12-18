import { getExpense } from "@/app/actions/finance";
import { ExpenseDetailView } from "@/components/finance/expense-detail";

export default async function FinanceBillPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const data = await getExpense(id);
  if (!data.success) return <p className="text-ignite-danger">{data.error}</p>;
  return <ExpenseDetailView data={data} backHref="/dashboard/finance/bills" />;
}
