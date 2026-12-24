import { getPickLists } from "@/app/actions/finance";
import { getAdvance } from "@/app/actions/finance-advances";
import { AdvanceDetailView } from "@/components/finance/advance-detail";

export default async function AdvancePage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const [res, picks] = await Promise.all([getAdvance(id), getPickLists()]);
  if (!res.success) return <p className="text-ignite-danger">{res.error}</p>;
  return <AdvanceDetailView data={res} lines={picks.success ? picks.lines : []} />;
}
