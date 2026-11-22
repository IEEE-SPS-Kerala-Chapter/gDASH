import { redirect } from "next/navigation";
import { getMyProfile } from "@/app/actions/profile";
import { getOpsRoster } from "@/app/actions/ops";
import { CommitteesManager } from "@/components/ops/committees-manager";
import { isAdminLevelRole } from "@/lib/roles";

export default async function CommitteesPage() {
  const profile = await getMyProfile();
  if (!profile || !isAdminLevelRole(profile.role)) redirect("/dashboard/ops");

  const roster = await getOpsRoster();
  if (!roster.success) return <p className="text-ignite-danger">{roster.error}</p>;

  return (
    <>
      <p className="m-0 font-ui text-[15px] leading-[1.55] text-ignite-muted">
        Put every staff member in a committee, plan shifts and add contact numbers. Volunteers see their own shifts and
        their leads under My shift.
      </p>
      <CommitteesManager staff={roster.staff} committees={roster.committees} shifts={roster.shifts} />
    </>
  );
}
