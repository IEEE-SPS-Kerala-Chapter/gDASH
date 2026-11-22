import { redirect } from "next/navigation";
import { getMyProfile } from "@/app/actions/profile";
import { getMyNotifications } from "@/app/actions/alerts";
import { NotificationsList } from "@/components/ops/notifications-list";
import { PageHeading } from "@/components/admin/ui";
import { canOpenOps } from "@/lib/ops-tabs";

// Opened from the bell in the top bar (not a sidebar item). Everyone sees
// only their own alerts.
export default async function NotificationsPage() {
  const profile = await getMyProfile();
  if (!profile || !canOpenOps(profile.role)) redirect("/dashboard");

  const first = await getMyNotifications();

  return (
    <div className="flex flex-col gap-4">
      <PageHeading title="Notifications" subtitle="Every alert sent to you, who sent it and when." />
      {first.success ? (
        <NotificationsList initialItems={first.items} initialHasMore={first.hasMore} />
      ) : (
        <p className="text-ignite-danger">{first.error}</p>
      )}
    </div>
  );
}
