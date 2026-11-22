import { redirect } from "next/navigation";
import { getMyProfile } from "@/app/actions/profile";
import { getMyOpsContext } from "@/app/actions/ops";
import { OpsTabBar } from "@/components/ops/tab-bar";
import { PageHeading } from "@/components/admin/ui";
import { canOpenOps, visibleOpsTabs } from "@/lib/ops-tabs";

// The Operations screen: one sidebar entry, with every ground-ops feature
// as a tab. Each tab page checks access again on its own.
export default async function OpsLayout({ children }: { children: React.ReactNode }) {
  const profile = await getMyProfile();
  if (!profile || !canOpenOps(profile.role)) redirect("/dashboard");

  const ctx = await getMyOpsContext();
  const tabs = visibleOpsTabs({
    role: profile.role,
    committees: ctx.success ? ctx.committees.map((c) => c.slug) : [],
  }).map(({ href, label }) => ({ href, label }));

  return (
    <div className="flex flex-col gap-4">
      <PageHeading title="Operations" />
      <OpsTabBar tabs={tabs} />
      <div className="flex flex-col gap-4">{children}</div>
    </div>
  );
}
