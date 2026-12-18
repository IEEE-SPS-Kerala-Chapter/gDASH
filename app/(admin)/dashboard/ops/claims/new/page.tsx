import { getMyClaims } from "@/app/actions/finance";
import { NewExpense } from "@/components/finance/new-expense";

export default async function NewClaimPage(props: { searchParams: Promise<{ mode?: string }> }) {
  const { mode } = await props.searchParams;
  const data = await getMyClaims();
  if (!data.success) return <p className="text-ignite-danger">{data.error}</p>;
  return (
    <NewExpense
      initialMode={mode === "bill" ? "bill" : "request"}
      picks={{ categories: data.categories, lines: data.lines }}
      vendors={[]}
      advances={data.advances
        .filter((a) => !a.settled_at)
        .map((a) => ({ id: a.id, ref_no: a.ref_no, purpose: a.purpose, balance_paise: a.amount_paise - a.returned_paise - a.spent_paise }))}
      isFinance={false}
      backHref="/dashboard/ops/claims"
      detailBase="/dashboard/ops/claims"
    />
  );
}
