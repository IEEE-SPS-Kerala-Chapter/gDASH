"use client";

import Link from "next/link";
import { Plus } from "lucide-react";
import type { MyClaimsData } from "@/app/actions/finance";
import { Panel, SectionLabel } from "@/components/admin/ui";
import { BudgetBar, EmptyState, StatusBadge } from "@/components/finance/ui";
import { advanceRef, expenseRef, formatDate, formatINR } from "@/lib/finance";

/**
 * Operations → My claims, for every staff member: ask before buying,
 * submit bills (straight from the phone camera), see what's owed to you,
 * your cash advances and, for committee leads, the committee's budget.
 */
export function MyClaims({ data }: { data: MyClaimsData }) {
  const owed = data.expenses.filter((e) => e.paid_by === "self" && e.status === "verified").reduce((a, e) => a + (e.amount_paise ?? 0), 0);
  const action = data.expenses.filter((e) => e.status === "needs_changes" || e.status === "approved");
  const openAdvances = data.advances.filter((a) => !a.settled_at);
  const committees = [...new Set(data.committeeLines.map((l) => l.committee_name))];

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <Link
          href="/dashboard/ops/claims/new?mode=bill"
          className="flex items-center gap-3 rounded-[20px] bg-ignite-primary px-5 py-4 text-ignite-on-primary hover:bg-ignite-primary-hover"
        >
          <Plus className="h-5 w-5 flex-none" />
          <span className="flex flex-col">
            <span className="font-ui text-[16px] font-bold">Submit a bill</span>
            <span className="font-ui text-[13px] opacity-80">Bought something? Snap the bill and send it.</span>
          </span>
        </Link>
        <Link
          href="/dashboard/ops/claims/new"
          className="flex items-center gap-3 rounded-[20px] border border-ignite-edge/[0.14] bg-ignite-surface px-5 py-4 text-ignite-ink hover:bg-ignite-lavender"
        >
          <Plus className="h-5 w-5 flex-none" />
          <span className="flex flex-col">
            <span className="font-ui text-[16px] font-bold">Ask before buying</span>
            <span className="font-ui text-[13px] text-ignite-muted">Get a spend approved by finance first.</span>
          </span>
        </Link>
      </div>

      {(owed > 0 || openAdvances.length > 0) && (
        <div className="flex flex-col gap-2">
          {owed > 0 && (
            <Panel className="px-4 py-3 font-ui text-[15px] text-ignite-ink">
              Finance owes you <strong>{formatINR(owed)}</strong>: your bills are accepted and the reimbursement is on its way.
            </Panel>
          )}
          {openAdvances.map((a) => {
            const left = a.amount_paise - a.spent_paise - a.returned_paise;
            return (
              <Panel key={a.id} className="flex flex-col gap-0.5 px-4 py-3 font-ui text-[14px]">
                <span className="text-ignite-ink">
                  <strong>Cash advance {advanceRef(a.ref_no)}</strong> · {a.purpose}
                </span>
                <span className="text-ignite-muted">
                  {formatINR(a.amount_paise)} given {formatDate(a.given_on)} · bills accepted {formatINR(a.spent_paise)}
                  {a.pending_paise ? ` · ${formatINR(a.pending_paise)} being checked` : ""} · returned {formatINR(a.returned_paise)} ·{" "}
                  <strong className="text-ignite-ink">{formatINR(left)} to account for</strong>
                </span>
                <span className="text-[13px] text-ignite-muted">Submit bills with &ldquo;Paid from my cash advance&rdquo;, and hand back what&apos;s left to finance.</span>
              </Panel>
            );
          })}
        </div>
      )}

      {action.length > 0 && (
        <section className="flex flex-col gap-2">
          <SectionLabel>Needs you</SectionLabel>
          {action.map((e) => (
            <ClaimRow key={e.id} e={e} highlight />
          ))}
        </section>
      )}

      <section className="flex flex-col gap-2">
        <SectionLabel>My requests and bills</SectionLabel>
        {data.expenses.length === 0 ? (
          <EmptyState>Nothing yet. Every bill you pay for the event goes here, so it&apos;s approved, recorded and reimbursed.</EmptyState>
        ) : (
          <Panel className="overflow-hidden">
            <ul className="m-0 list-none divide-y divide-ignite-edge/[0.06] p-0">
              {data.expenses.map((e) => (
                <li key={e.id}>
                  <ClaimRow e={e} />
                </li>
              ))}
            </ul>
          </Panel>
        )}
      </section>

      {committees.map((name) => {
        const ls = data.committeeLines.filter((l) => l.committee_name === name);
        const sum = (k: "budget_paise" | "spent_paise" | "committed_paise" | "remaining_paise") => ls.reduce((a, l) => a + l[k], 0);
        return (
          <Panel key={name} className="flex flex-col gap-3 p-4 sm:p-5">
            <div className="flex flex-col gap-1">
              <SectionLabel>{name} committee budget</SectionLabel>
              <span className="font-ui text-[14px] text-ignite-muted">
                {formatINR(sum("spent_paise"))} spent · {formatINR(sum("committed_paise"))} committed ·{" "}
                <strong className="text-ignite-ink">{formatINR(sum("remaining_paise"))} left</strong> of {formatINR(sum("budget_paise"))}
              </span>
              <BudgetBar budgetPaise={sum("budget_paise")} spentPaise={sum("spent_paise")} committedPaise={sum("committed_paise")} />
            </div>
            <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
              {ls.map((l, i) => (
                <li key={i} className="flex flex-wrap items-baseline justify-between gap-2 font-ui text-[13px]">
                  <span className="text-ignite-ink">
                    {l.category_name} · {l.section && l.section !== l.category_name ? `${l.section} · ` : ""}
                    {l.description}
                  </span>
                  <span className={l.remaining_paise < 0 ? "font-bold text-ignite-danger" : "tabular-nums text-ignite-muted"}>
                    {formatINR(l.remaining_paise)} left of {formatINR(l.budget_paise)}
                  </span>
                </li>
              ))}
            </ul>
          </Panel>
        );
      })}
    </div>
  );
}

function ClaimRow({ e, highlight = false }: { e: MyClaimsData["expenses"][number]; highlight?: boolean }) {
  const inner = (
    <>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="font-ui text-[12px] font-bold text-ignite-muted">
          {expenseRef(e.ref_no)} · {formatDate(e.created_at)}
        </span>
        <span className="truncate font-ui text-[15px] font-semibold text-ignite-ink">{e.title}</span>
        {e.status === "needs_changes" && e.last_feedback && <span className="font-ui text-[13px] text-ignite-danger">Finance: {e.last_feedback}</span>}
        {e.status === "rejected" && e.last_feedback && <span className="font-ui text-[13px] text-ignite-muted">Finance: {e.last_feedback}</span>}
        {e.status === "approved" && <span className="font-ui text-[13px] text-ignite-success">Approved. Buy it, then add the bill here.</span>}
        {e.status === "paid" && e.paid_by === "self" && (
          <span className="font-ui text-[13px] text-ignite-muted">
            Reimbursed {formatDate(e.paid_on)}
            {e.payment_ref ? ` · ref ${e.payment_ref}` : ""}
          </span>
        )}
      </span>
      <span className="flex flex-none flex-col items-end gap-1">
        <span className="font-ui text-[15px] font-semibold tabular-nums text-ignite-ink">{formatINR(e.amount_paise ?? e.estimate_paise)}</span>
        <StatusBadge status={e.status} />
      </span>
    </>
  );
  return (
    <Link
      href={`/dashboard/ops/claims/${e.id}`}
      className={
        highlight
          ? "flex items-center gap-3 rounded-[20px] border border-ignite-warn/40 bg-ignite-warn-pale/40 px-4 py-3"
          : "flex items-center gap-3 px-4 py-3 hover:bg-ignite-lavender/50"
      }
    >
      {inner}
    </Link>
  );
}
