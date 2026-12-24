import { getFinAccess } from "@/app/actions/finance";
import { ReportsView } from "@/components/finance/reports";
import { availableReports } from "@/lib/finance-report-keys";
import { seesAll } from "@/lib/finance";

export default async function ReportsPage() {
  const access = await getFinAccess();
  const keys = access ? availableReports(access) : [];
  if (!access || !keys.length) return <p className="text-ignite-danger">No reports for your access.</p>;
  return <ReportsView keys={keys} requesterOnly={access.requester && !seesAll(access)} />;
}
