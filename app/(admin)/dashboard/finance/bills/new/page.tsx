import { getVendors, listExpenses } from "@/app/actions/finance";
import { NewExpense } from "@/components/finance/new-expense";

export default async function FinanceNewBillPage(props: { searchParams: Promise<{ mode?: string }> }) {
  const { mode } = await props.searchParams;
  const [picks, vendors] = await Promise.all([listExpenses(), getVendors()]);
  if (!picks.success) return <p className="text-ignite-danger">{picks.error}</p>;
  return (
    <NewExpense
      initialMode={mode === "bill" ? "bill" : "request"}
      picks={{ categories: picks.categories, lines: picks.lines }}
      vendors={vendors.success ? vendors.vendors.map((v) => ({ id: v.id, name: v.name })) : []}
      // Finance records these for the organisation: no personal advances.
      advances={[]}
      isFinance
      backHref="/dashboard/finance/bills"
      detailBase="/dashboard/finance/bills"
    />
  );
}
