import { Skeleton } from "@/components/admin/ui";

export default function FinanceLoading() {
  return (
    <div className="flex flex-col gap-4">
      <Skeleton className="h-24 w-full rounded-[20px]" />
      <Skeleton className="h-64 w-full rounded-[20px]" />
    </div>
  );
}
