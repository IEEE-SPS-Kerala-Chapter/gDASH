import { getFinAccess, getPickLists } from "@/app/actions/finance";
import { BillForm } from "@/components/finance/bill-form";
import { Notice } from "@/components/finance/ui";

export default async function NewBillPage() {
  const [access, picks] = await Promise.all([getFinAccess(), getPickLists()]);
  if (!access?.requester || !picks.success) return <p className="text-ignite-danger">Only people given requester access can raise a vendor bill.</p>;
  if (!access.submissions_enabled) return <Notice tone="warn">New requests are paused for now.</Notice>;
  return <BillForm id={null} lines={picks.lines} vendors={picks.vendors} committees={picks.committees} homeState={picks.homeState} />;
}
