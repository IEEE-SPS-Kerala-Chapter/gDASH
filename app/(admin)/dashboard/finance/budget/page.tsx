import { getBudget } from "@/app/actions/finance";
import { BudgetView } from "@/components/finance/budget-view";

export default async function BudgetPage() {
  const data = await getBudget();
  if (!data.success) return <p className="text-ignite-danger">{data.error}</p>;
  return <BudgetView data={data} />;
}
