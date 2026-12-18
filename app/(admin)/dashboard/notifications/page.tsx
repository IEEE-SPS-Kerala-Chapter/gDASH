import { redirect } from "next/navigation";
import { getMyProfile } from "@/app/actions/profile";
import { getMyNotifications } from "@/app/actions/alerts";
import { getMyMessageTargets } from "@/app/actions/messages";
import { NotificationsList } from "@/components/ops/notifications-list";
import { PageHeading } from "@/components/admin/ui";
import { canOpenOps } from "@/lib/ops-tabs";

// Opened from the bell in the top bar (not a sidebar item). Everyone sees
// only their own alerts. ?compose=control_room opens a new message.
export default async function NotificationsPage(props: { searchParams: Promise<{ compose?: string }> }) {
  const profile = await getMyProfile();
  if (!profile || !canOpenOps(profile.role)) redirect("/dashboard");

  const [first, targets, params] = await Promise.all([getMyNotifications(), getMyMessageTargets(), props.searchParams]);
  const compose = params.compose === "control_room" ? ({ mode: "new", to: "control_room" } as const) : null;

  return (
    <div className="flex flex-col gap-4">
      <PageHeading
        title="Notifications"
        subtitle="Every alert and message sent to you, who sent it and when. Message the control room or your committee from here."
      />
      {first.success ? (
        <NotificationsList
          initialItems={first.items}
          initialHasMore={first.hasMore}
          committees={targets.success ? targets.committees : []}
          initialCompose={compose}
        />
      ) : (
        <p className="text-ignite-danger">{first.error}</p>
      )}
    </div>
  );
}
