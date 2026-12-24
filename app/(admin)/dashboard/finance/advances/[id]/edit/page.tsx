import { getPickLists } from "@/app/actions/finance";
import { getAdvance } from "@/app/actions/finance-advances";
import { getMyProfile } from "@/app/actions/profile";
import { AdvanceForm } from "@/components/finance/advance-form";

export default async function EditAdvancePage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const [res, picks, profile] = await Promise.all([getAdvance(id), getPickLists(), getMyProfile()]);
  if (!res.success) return <p className="text-ignite-danger">{res.error}</p>;
  if (!res.isMine || !["draft", "returned"].includes(res.advance.approval_status) || !picks.success) {
    return <p className="text-ignite-danger">This request can&apos;t be edited now.</p>;
  }
  return (
    <AdvanceForm
      id={id}
      initial={res.advance as never}
      lines={picks.lines}
      committees={picks.committees}
      requesterName={profile?.fullName ?? ""}
    />
  );
}
