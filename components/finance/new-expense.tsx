"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import type { PickLists } from "@/app/actions/finance";
import { Panel } from "@/components/admin/ui";
import { ExpenseForm, type AdvanceOption } from "@/components/finance/expense-form";

export function NewExpense({
  initialMode,
  picks,
  vendors,
  advances,
  isFinance,
  backHref,
  detailBase,
}: {
  initialMode: "request" | "bill";
  picks: PickLists;
  vendors: { id: string; name: string }[];
  advances: AdvanceOption[];
  isFinance: boolean;
  backHref: string;
  detailBase: string;
}) {
  const router = useRouter();
  return (
    <div className="flex flex-col gap-4">
      <Link href={backHref} className="flex items-center gap-1.5 self-start font-ui text-[14px] font-semibold text-ignite-muted hover:text-ignite-ink">
        <ArrowLeft className="h-4 w-4" /> Back
      </Link>
      <Panel className="flex flex-col gap-4 p-5 sm:p-6">
        <h2 className="m-0 font-display text-[20px] font-bold text-ignite-ink">New request or bill</h2>
        <ExpenseForm
          initialMode={initialMode}
          picks={picks}
          vendors={vendors}
          advances={advances}
          isFinance={isFinance}
          onSaved={(id) => router.push(`${detailBase}/${id}`)}
          onCancel={() => router.push(backHref)}
        />
      </Panel>
    </div>
  );
}
