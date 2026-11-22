import { redirect } from "next/navigation";
import { getCheckpoints } from "@/app/actions/checkin";
import { getMyProfile } from "@/app/actions/profile";
import { CheckpointsPanel } from "@/components/checkin/checkpoints-panel";
import { isAdminLevelRole } from "@/lib/roles";

export default async function CheckInSetupPage() {
  const profile = await getMyProfile();
  if (!profile || !isAdminLevelRole(profile.role)) {
    redirect("/dashboard");
  }

  const result = await getCheckpoints();

  return (
    <div className="flex flex-col gap-4">
      <p className="m-0 font-ui text-[15px] leading-[1.55] text-ignite-muted">Open venue check-in and meals for scanning on event day. Only shortlisted teams can be scanned.</p>
      {result.success ? <CheckpointsPanel checkpoints={result.checkpoints} /> : <p className="text-ignite-danger">{result.error}</p>}
    </div>
  );
}
