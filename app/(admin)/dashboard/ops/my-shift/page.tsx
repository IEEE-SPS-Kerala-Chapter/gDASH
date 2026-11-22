import { redirect } from "next/navigation";
import { getMyProfile } from "@/app/actions/profile";
import { getMyOpsContext } from "@/app/actions/ops";
import { MyShift } from "@/components/ops/my-shift";
import { canOpenOps } from "@/lib/ops-tabs";

export default async function MyShiftPage() {
  const profile = await getMyProfile();
  if (!profile || !canOpenOps(profile.role)) redirect("/dashboard");

  const ctx = await getMyOpsContext();
  if (!ctx.success) return <p className="text-ignite-danger">{ctx.error}</p>;

  return <MyShift committees={ctx.committees} shifts={ctx.shifts} leads={ctx.leads} />;
}
