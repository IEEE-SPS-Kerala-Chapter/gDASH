"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Paperclip, Plus, Search } from "lucide-react";
import type { ExpenseRow } from "@/app/actions/finance";
import { Panel, Select, TextInput } from "@/components/admin/ui";
import { EmptyState, StatusBadge } from "@/components/finance/ui";
import { EXPENSE_STATUS, expenseRef, formatDate, formatINR, type ExpenseStatus } from "@/lib/finance";

type Filter = "all" | "open" | ExpenseStatus | "missing";

/** Finance → Bills & requests: everything, filterable. */
export function ExpensesBrowser({ expenses, categories }: { expenses: ExpenseRow[]; categories: { id: string; name: string }[] }) {
  const params = useSearchParams();
  const [filter, setFilter] = useState<Filter>(params.get("missing") ? "missing" : "all");
  const [category, setCategory] = useState("");
  const [q, setQ] = useState("");

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return expenses.filter((e) => {
      if (filter === "open" && !["requested", "approved", "submitted", "needs_changes", "verified"].includes(e.status)) return false;
      if (filter === "missing" && !(["submitted", "verified", "paid"].includes(e.status) && e.bill_count === 0)) return false;
      if (filter !== "all" && filter !== "open" && filter !== "missing" && e.status !== filter) return false;
      if (category && e.category_id !== category) return false;
      if (needle) {
        const hay = [expenseRef(e.ref_no), e.title, e.vendor_name, e.submitted_by_name, e.bill_no, e.line_label, e.payment_ref]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [expenses, filter, category, q]);

  const total = rows.reduce((a, e) => a + (e.amount_paise ?? e.estimate_paise ?? 0), 0);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ignite-muted" />
          <TextInput value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search title, vendor, person, EXP number, UTR…" className="py-2.5 pl-10 text-[15px]" />
        </div>
        <Select value={filter} onChange={(e) => setFilter(e.target.value as Filter)} className="py-2.5 text-[15px] lg:w-[200px]" aria-label="Status">
          <option value="all">All statuses</option>
          <option value="open">Not closed yet</option>
          <option value="missing">Missing bill document</option>
          {(Object.keys(EXPENSE_STATUS) as ExpenseStatus[]).map((s) => (
            <option key={s} value={s}>
              {EXPENSE_STATUS[s].label}
            </option>
          ))}
        </Select>
        <Select value={category} onChange={(e) => setCategory(e.target.value)} className="py-2.5 text-[15px] lg:w-[200px]" aria-label="Category">
          <option value="">All categories</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
        <div className="flex gap-2">
          <Link
            href="/dashboard/finance/bills/new?mode=bill"
            className="inline-flex flex-none items-center gap-1.5 rounded-full bg-ignite-primary px-4 py-2.5 font-ui text-[14px] font-bold text-ignite-on-primary hover:bg-ignite-primary-hover"
          >
            <Plus className="h-4 w-4" /> Record a bill
          </Link>
          <Link
            href="/dashboard/finance/bills/new"
            className="inline-flex flex-none items-center gap-1.5 rounded-full border border-ignite-edge/[0.16] px-4 py-2.5 font-ui text-[14px] font-semibold text-ignite-ink hover:bg-ignite-lavender"
          >
            Request
          </Link>
        </div>
      </div>

      <p className="m-0 font-ui text-[13px] text-ignite-muted">
        {rows.length} shown · {formatINR(total)}
      </p>

      {rows.length === 0 ? (
        <EmptyState>Nothing matches.</EmptyState>
      ) : (
        <Panel className="overflow-hidden">
          <ul className="m-0 list-none divide-y divide-ignite-edge/[0.06] p-0">
            {rows.map((e) => (
              <li key={e.id}>
                <Link href={`/dashboard/finance/bills/${e.id}`} className="flex flex-col gap-1 px-4 py-3 hover:bg-ignite-lavender/50 sm:flex-row sm:items-center sm:gap-4">
                  <span className="w-[76px] flex-none font-ui text-[12px] font-bold text-ignite-muted">{expenseRef(e.ref_no)}</span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate font-ui text-[15px] font-semibold text-ignite-ink">{e.title}</span>
                    <span className="truncate font-ui text-[12px] text-ignite-muted">
                      {e.category_name}
                      {e.line_label ? ` · ${e.line_label}` : " · no line yet"}
                      {e.vendor_name ? ` · ${e.vendor_name}` : ""} · {e.submitted_by_name} · {formatDate(e.bill_date ?? e.created_at)}
                    </span>
                  </span>
                  <span className="flex flex-none items-center gap-3">
                    {e.amount_paise !== null && (
                      <span className={`flex items-center gap-1 font-ui text-[12px] ${e.bill_count ? "text-ignite-muted" : "font-semibold text-ignite-danger"}`} title="Files">
                        <Paperclip className="h-3.5 w-3.5" />
                        {e.file_count}
                      </span>
                    )}
                    <span className="w-[110px] text-right font-ui text-[15px] font-semibold tabular-nums text-ignite-ink">
                      {formatINR(e.amount_paise ?? e.estimate_paise)}
                    </span>
                    <span className="w-[120px] text-right">
                      <StatusBadge status={e.status} />
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}
