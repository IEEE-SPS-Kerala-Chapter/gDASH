import { listExpenses } from "@/app/actions/finance";
import { ExpensesBrowser } from "@/components/finance/expenses-browser";

export default async function FinanceBillsPage() {
  const data = await listExpenses();
  if (!data.success) return <p className="text-ignite-danger">{data.error}</p>;
  return <ExpensesBrowser expenses={data.expenses} categories={data.categories} />;
}
