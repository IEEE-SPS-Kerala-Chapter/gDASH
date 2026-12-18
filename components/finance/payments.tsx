"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ExpenseRow } from "@/app/actions/finance";
import { Panel, SectionLabel } from "@/components/admin/ui";
import { EmptyState, SmallButton, StatusBadge } from "@/components/finance/ui";
import { MarkPaidDialog } from "@/components/finance/expense-detail";
import { PAYMENT_MODE_LABELS, expenseRef, formatDate, formatINR } from "@/lib/finance";

type Group = { key: string; payee: string; kind: "reimburse" | "vendor"; rows: ExpenseRow[] };

/**
 * Finance → Payments: verified bills waiting to be paid, grouped by who
 * gets the money (a staff member to reimburse, or a vendor), so one
 * transfer can settle several bills.
 */
export function PaymentsView({ data }: { data: { callerId: string; payables: ExpenseRow[]; recentlyPaid: ExpenseRow[] } }) {
  const router = useRouter();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [paying, setPaying] = useState<{ ids: string[]; total: number; payee: string } | null>(null);

  const groups = useMemo(() => {
    const map = new Map<string, Group>();
    for (const e of data.payables) {
      const key = e.paid_by === "self" ? `p:${e.submitted_by}` : `v:${(e.vendor_id ?? e.vendor_name ?? "").toLowerCase() || "unknown"}`;
      const g = map.get(key) ?? {
        key,
        payee: e.paid_by === "self" ? e.submitted_by_name : e.vendor_name || "Vendor not named",
        kind: e.paid_by === "self" ? "reimburse" : "vendor",
        rows: [],
      };
      g.rows.push(e);
      map.set(key, g);
    }
    return [...map.values()].sort((a, b) => (a.kind === b.kind ? a.payee.localeCompare(b.payee) : a.kind === "reimburse" ? -1 : 1));
  }, [data.payables]);

  function toggle(id: string) {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  }

  return (
    <div className="flex flex-col gap-5">
      <p className="m-0 font-ui text-[14px] text-ignite-muted">
        Verified bills, by who gets paid. Tick the bills one transfer covers, then record it with its UTR. You can&apos;t mark your own reimbursement paid.
      </p>

      {groups.length === 0 ? (
        <EmptyState>Nothing to pay right now.</EmptyState>
      ) : (
        groups.map((g) => {
          const chosen = g.rows.filter((r) => selected.has(r.id));
          const own = g.kind === "reimburse" && g.rows[0]?.submitted_by === data.callerId;
          const total = (rows: ExpenseRow[]) => rows.reduce((a, r) => a + (r.amount_paise ?? 0), 0);
          return (
            <Panel key={g.key} className="flex flex-col gap-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-col">
                  <span className="font-ui text-[16px] font-bold text-ignite-ink">{g.payee}</span>
                  <span className="font-ui text-[12px] text-ignite-muted">{g.kind === "reimburse" ? "Reimbursement" : "Vendor payment"}</span>
                </div>
                <span className="font-display text-[20px] font-bold tabular-nums text-ignite-ink">{formatINR(total(g.rows))}</span>
              </div>
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {g.rows.map((r) => (
                  <li key={r.id} className="flex items-center gap-3 rounded-xl px-1 py-1.5">
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-ignite-primary"
                      checked={selected.has(r.id)}
                      onChange={() => toggle(r.id)}
                      disabled={own}
                      aria-label={`Select ${expenseRef(r.ref_no)}`}
                    />
                    <Link href={`/dashboard/finance/bills/${r.id}`} className="min-w-0 flex-1 truncate font-ui text-[14px] text-ignite-ink hover:underline">
                      <span className="font-bold text-ignite-muted">{expenseRef(r.ref_no)}</span> {r.title}
                      {r.bill_no ? <span className="text-ignite-muted"> · bill {r.bill_no}</span> : null}
                    </Link>
                    <span className="font-ui text-[14px] tabular-nums text-ignite-ink">{formatINR(r.amount_paise)}</span>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap items-center gap-2">
                {own ? (
                  <span className="font-ui text-[13px] text-ignite-muted">This is your own reimbursement: another finance member pays it.</span>
                ) : (
                  <>
                    <SmallButton
                      tone="primary"
                      disabled={!chosen.length}
                      onClick={() => setPaying({ ids: chosen.map((c) => c.id), total: total(chosen), payee: g.payee })}
                    >
                      {chosen.length ? `Pay ${formatINR(total(chosen))}` : "Tick bills to pay"}
                    </SmallButton>
                    {chosen.length < g.rows.length && (
                      <SmallButton
                        onClick={() => {
                          const next = new Set(selected);
                          g.rows.forEach((r) => next.add(r.id));
                          setSelected(next);
                        }}
                      >
                        Select all {g.rows.length}
                      </SmallButton>
                    )}
                  </>
                )}
              </div>
            </Panel>
          );
        })
      )}

      <Panel className="flex flex-col gap-2 p-4">
        <SectionLabel>Recently paid</SectionLabel>
        {data.recentlyPaid.length === 0 ? (
          <p className="m-0 font-ui text-[14px] text-ignite-muted">No payments yet.</p>
        ) : (
          data.recentlyPaid.map((r) => (
            <Link key={r.id} href={`/dashboard/finance/bills/${r.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 rounded-xl px-2 py-1.5 hover:bg-ignite-lavender">
              <span className="w-[72px] font-ui text-[12px] font-bold text-ignite-muted">{expenseRef(r.ref_no)}</span>
              <span className="min-w-0 flex-1 truncate font-ui text-[14px] text-ignite-ink">
                {r.title} · {r.paid_by === "self" ? r.submitted_by_name : r.vendor_name || "vendor"}
              </span>
              <span className="font-ui text-[12px] text-ignite-muted">
                {PAYMENT_MODE_LABELS[r.payment_mode ?? ""] ?? r.payment_mode} {r.payment_ref ?? ""} · {formatDate(r.paid_on)}
              </span>
              <span className="font-ui text-[14px] tabular-nums text-ignite-ink">{formatINR(r.amount_paise)}</span>
              <StatusBadge status={r.status} />
            </Link>
          ))
        )}
      </Panel>

      {paying && (
        <MarkPaidDialog
          ids={paying.ids}
          totalPaise={paying.total}
          payee={paying.payee}
          onClose={() => setPaying(null)}
          onDone={() => {
            setPaying(null);
            setSelected(new Set());
            router.refresh();
          }}
        />
      )}
    </div>
  );
}
