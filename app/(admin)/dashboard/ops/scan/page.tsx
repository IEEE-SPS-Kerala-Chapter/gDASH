import { redirect } from "next/navigation";
import { getOpenCheckpoints } from "@/app/actions/checkin";
import { getMyProfile } from "@/app/actions/profile";
import { Scanner } from "@/components/checkin/scanner";

// Event-day scanning (venue check-in and meals) — volunteers, admins and
// super-admins. Judges have no part in it.
export default async function ScanPage() {
  const profile = await getMyProfile();
  if (!profile || !["volunteer", "admin", "super_admin"].includes(profile.role)) {
    redirect("/dashboard");
  }

  const result = await getOpenCheckpoints();

  return (
    <div className="flex flex-col gap-4">
      <p className="m-0 font-ui text-[15px] leading-[1.55] text-ignite-muted">Scan a participant’s ID-card QR code. Only shortlisted teams are accepted.</p>
      {result.success ? <Scanner checkpoints={result.checkpoints} /> : <p className="text-ignite-danger">{result.error}</p>}
    </div>
  );
}
