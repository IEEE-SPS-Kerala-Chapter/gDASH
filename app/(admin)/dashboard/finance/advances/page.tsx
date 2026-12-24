import { getFinAccess } from "@/app/actions/finance";
import { listAdvances } from "@/app/actions/finance-advances";
import { AdvanceList } from "@/components/finance/request-lists";
import { seesAll } from "@/lib/finance";

export default async function AdvancesPage() {
  const access = await getFinAccess();
  if (!access) return null;
  const all = seesAll(access);
  const res = await listAdvances(all ? "all" : "mine");
  if (!res.success) return <p className="text-ignite-danger">{res.error}</p>;
  return <AdvanceList advances={res.advances} all={all} canCreate={access.requester && access.submissions_enabled} />;
}
