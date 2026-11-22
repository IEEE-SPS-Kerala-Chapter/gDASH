import { redirect } from "next/navigation";
import { getMyProfile } from "@/app/actions/profile";
import { getAlertsAdmin } from "@/app/actions/alerts";
import { AlertsAdmin } from "@/components/ops/alerts-admin";
import { isAdminLevelRole } from "@/lib/roles";

export default async function AlertsAdminPage() {
  const profile = await getMyProfile();
  if (!profile || !isAdminLevelRole(profile.role)) redirect("/dashboard/ops");

  const data = await getAlertsAdmin();
  if (!data.success) return <p className="text-ignite-danger">{data.error}</p>;

  return (
    <>
      <p className="m-0 font-ui text-[15px] leading-[1.55] text-ignite-muted">
        Send announcements to everyone, a committee or one person. Alerts reach people in gdash (the bell), as phone
        notifications and on Telegram. Check who can be reached and link the Telegram groups here.
      </p>
      <AlertsAdmin data={data} />
    </>
  );
}
