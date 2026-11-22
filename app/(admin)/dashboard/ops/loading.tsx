import { Skeleton } from "@/components/admin/ui";

export default function OpsLoading() {
  return (
    <div className="flex flex-col gap-4">
      <Skeleton className="h-10 w-full max-w-[520px] rounded-full" />
      <Skeleton className="h-40 w-full rounded-[20px]" />
      <Skeleton className="h-40 w-full rounded-[20px]" />
    </div>
  );
}
