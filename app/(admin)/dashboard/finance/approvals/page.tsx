import { getApprovals } from "@/app/actions/finance";
import { ApprovalsView } from "@/components/finance/approvals";

export default async function FinanceApprovalsPage() {
  const data = await getApprovals();
  if (!data.success) return <p className="text-ignite-danger">{data.error}</p>;
  return <ApprovalsView data={data} />;
}
