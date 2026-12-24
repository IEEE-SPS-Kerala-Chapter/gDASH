import { getDashboard } from "@/app/actions/finance-reports";
import { ApprovalsView } from "@/components/finance/approvals";
import { Notice, RowLink } from "@/components/finance/ui";

export default async function ApprovalsPage() {
  const data = await getDashboard();
  if (!data.success) return <p className="text-ignite-danger">{data.error}</p>;
  if (data.access.owner && !data.access.owner_ok) {
    return (
      <Notice tone="danger">
        Sign in with two-factor authentication to act as Budget Owner. Set up an authenticator app on <RowLink href="/dashboard/profile">your profile</RowLink>, then sign out and in again.
      </Notice>
    );
  }
  if (!data.owner) return <p className="text-ignite-danger">Only the Budget Owner approves requests.</p>;
  return <ApprovalsView owner={data.owner} />;
}
