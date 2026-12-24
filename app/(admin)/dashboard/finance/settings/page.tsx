import { getFinanceSettings } from "@/app/actions/finance";
import { SettingsView } from "@/components/finance/settings";

export default async function FinanceSettingsPage() {
  const data = await getFinanceSettings();
  if (!data.success) return <p className="text-ignite-danger">{data.error}</p>;
  return <SettingsView data={data} />;
}
