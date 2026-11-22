import { redirect } from "next/navigation";
import { getMyProfile } from "@/app/actions/profile";
import { getMyOpsContext } from "@/app/actions/ops";
import { canOpenOps, visibleOpsTabs } from "@/lib/ops-tabs";

// /dashboard/ops opens the first tab this person can see.
export default async function OpsIndexPage() {
  const profile = await getMyProfile();
  if (!profile || !canOpenOps(profile.role)) redirect("/dashboard");
  const ctx = await getMyOpsContext();
  const [first] = visibleOpsTabs({
    role: profile.role,
    committees: ctx.success ? ctx.committees.map((c) => c.slug) : [],
  });
  redirect(first?.href ?? "/dashboard");
}
