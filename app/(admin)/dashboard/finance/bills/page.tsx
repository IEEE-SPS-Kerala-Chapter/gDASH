import { getFinAccess } from "@/app/actions/finance";
import { listBills } from "@/app/actions/finance-bills";
import { BillList } from "@/components/finance/request-lists";
import { seesAll } from "@/lib/finance";

export default async function BillsPage() {
  const access = await getFinAccess();
  if (!access) return null;
  const all = seesAll(access);
  const res = await listBills(all ? "all" : "mine");
  if (!res.success) return <p className="text-ignite-danger">{res.error}</p>;
  return <BillList bills={res.bills} all={all} canCreate={access.requester && access.submissions_enabled} />;
}
