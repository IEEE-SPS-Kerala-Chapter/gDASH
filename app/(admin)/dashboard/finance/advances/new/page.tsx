import { getFinAccess, getPickLists } from "@/app/actions/finance";
import { getMyProfile } from "@/app/actions/profile";
import { AdvanceForm } from "@/components/finance/advance-form";
import { Notice } from "@/components/finance/ui";

export default async function NewAdvancePage() {
  const [access, picks, profile] = await Promise.all([getFinAccess(), getPickLists(), getMyProfile()]);
  if (!access?.requester || !picks.success) return <p className="text-ignite-danger">Only people given requester access can ask for a cash advance.</p>;
  if (!access.submissions_enabled) return <Notice tone="warn">New requests are paused for now.</Notice>;
  return <AdvanceForm id={null} lines={picks.lines} committees={picks.committees} requesterName={profile?.fullName ?? ""} />;
}
