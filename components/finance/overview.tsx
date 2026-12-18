import Link from "next/link";
import { AlertTriangle, ChevronRight, Lock, LockOpen } from "lucide-react";
import type { FinanceOverview } from "@/app/actions/finance";
import { Panel, SectionLabel } from "@/components/admin/ui";
import { BudgetBar, Stat, StatusBadge } from "@/components/finance/ui";
import { expenseRef, formatDate, formatINR, formatINRShort, usedPercent } from "@/lib/finance";

/** Finance → Overview. Server-rendered: everything here is read-only. */
export function FinanceOverviewView({ data }: { data: FinanceOverview }) {
  const { totals: t, todo, settings } = data;
  const used = t.spent_paise + t.committed_paise;
  const cashGap = t.spent_paise + t.committed_paise - t.funds_received_paise;

  const todos = [
    { n: todo.to_approve, label: "spend requests to approve", href: "/dashboard/finance/approvals" },
    { n: todo.to_verify, label: "bills to verify", href: "/dashboard/finance/approvals" },
    { n: todo.to_pay, label: "verified bills to pay", href: "/dashboard/finance/payments" },
    { n: todo.pending_reallocations, label: "reallocations awaiting the super-admin", href: "/dashboard/finance/approvals" },
    { n: todo.missing_bills, label: "bills with no document attached", href: "/dashboard/finance/bills?missing=1" },
    { n: todo.open_advances, label: "cash advances not settled", href: "/dashboard/finance/advances" },
    { n: todo.over_budget_lines, label: "budget lines over budget", href: "/dashboard/finance/budget" },
  ].filter((x) => x.n > 0);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2 font-ui text-[13px] text-ignite-muted">
        {settings.budget_locked_at ? (
          <>
            <Lock className="h-3.5 w-3.5" /> Approved budget locked {formatDate(settings.budget_locked_at)}
            {settings.budget_locked_by_name ? ` by ${settings.budget_locked_by_name}` : ""}.
          </>
        ) : (
          <>
            <LockOpen className="h-3.5 w-3.5 text-ignite-warn" />
            <span className="text-ignite-warn">
              The budget isn&apos;t locked yet. Check it against the approved sheet, then the super-admin locks it in{" "}
              <Link href="/dashboard/finance/budget" className="underline">
                Budget
              </Link>
              .
            </span>
          </>
        )}
        <span>· Approvals above {formatINR(settings.approval_limit_paise)} need the super-admin.</span>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Approved budget" value={formatINRShort(t.budget_paise)} hint={formatINR(t.budget_paise)} />
        <Stat label="Spent" value={formatINRShort(t.spent_paise)} hint={`${formatINR(t.paid_paise)} paid out`} />
        <Stat label="Committed" value={formatINRShort(t.committed_paise)} hint="Approved, not yet billed or verified" />
        <Stat
          label="Left to spend"
          value={formatINRShort(t.remaining_paise)}
          tone={t.remaining_paise < 0 ? "danger" : undefined}
          hint={`${usedPercent(used, t.budget_paise)}% used`}
        />
        <Stat
          label="Funds received"
          value={formatINRShort(t.funds_received_paise)}
          hint={t.funds_committed_paise ? `of ${formatINR(t.funds_committed_paise)} committed` : "No funders recorded yet"}
        />
        <Stat
          label="Reimbursements owed"
          value={formatINRShort(t.reimbursements_owed_paise)}
          tone={t.reimbursements_owed_paise > 0 ? "warn" : undefined}
          hint="To staff who paid themselves"
        />
        <Stat label="Owed to vendors" value={formatINRShort(t.vendor_payable_paise)} hint="Verified bills, unpaid" />
        <Stat label="Cash with people" value={formatINRShort(t.cash_out_paise)} hint="Advances not yet accounted for" />
      </div>

      {cashGap > 0 && t.funds_committed_paise + t.funds_received_paise > 0 && (
        <p className="m-0 flex items-center gap-2 rounded-xl bg-ignite-warn-pale px-3 py-2 font-ui text-[14px] font-semibold text-ignite-warn">
          <AlertTriangle className="h-4 w-4 flex-none" />
          Spent and committed ({formatINR(used)}) is {formatINR(cashGap)} more than the funds received so far.
        </p>
      )}

      {todos.length > 0 && (
        <Panel className="flex flex-col gap-1 p-4">
          <SectionLabel>To do</SectionLabel>
          {todos.map((x) => (
            <Link key={x.label} href={x.href} className="flex items-center justify-between rounded-xl px-2 py-2 font-ui text-[15px] text-ignite-ink hover:bg-ignite-lavender">
              <span>
                <strong className="tabular-nums">{x.n}</strong> {x.label}
              </span>
              <ChevronRight className="h-4 w-4 text-ignite-muted" />
            </Link>
          ))}
        </Panel>
      )}

      <Panel className="flex flex-col gap-3 p-4 sm:p-5">
        <div className="flex items-center justify-between">
          <SectionLabel>By category</SectionLabel>
          <span className="font-ui text-[12px] text-ignite-muted">Solid: spent · light: committed</span>
        </div>
        <div className="flex flex-col gap-3.5">
          {data.categories.map((c) => {
            const u = c.spent_paise + c.committed_paise;
            return (
              <Link key={c.id} href={`/dashboard/finance/budget#cat-${c.code}`} className="flex flex-col gap-1.5 rounded-xl px-1 py-0.5 hover:bg-ignite-lavender/40">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 font-ui text-[14px]">
                  <span className="font-semibold text-ignite-ink">{c.name}</span>
                  <span className="tabular-nums text-ignite-muted">
                    {formatINR(u)} of {formatINR(c.budget_paise)} ·{" "}
                    <span className={c.remaining_paise < 0 ? "font-bold text-ignite-danger" : "text-ignite-ink"}>{formatINR(c.remaining_paise)} left</span>
                  </span>
                </div>
                <BudgetBar budgetPaise={c.budget_paise} spentPaise={c.spent_paise} committedPaise={c.committed_paise} />
              </Link>
            );
          })}
        </div>
      </Panel>

      {data.hotLines.length > 0 && (
        <Panel className="flex flex-col gap-2 p-4 sm:p-5">
          <SectionLabel>Lines close to or over budget</SectionLabel>
          {data.hotLines.map((l) => (
            <div key={l.id} className="flex flex-wrap items-baseline justify-between gap-2 font-ui text-[14px]">
              <span className="text-ignite-ink">
                {l.category_name} · {l.section && l.section !== l.category_name ? `${l.section} · ` : ""}
                {l.description}
              </span>
              <span className={l.remaining_paise < 0 ? "font-bold text-ignite-danger" : "text-ignite-warn"}>
                {usedPercent(l.spent_paise + l.committed_paise, l.budget_paise)}% · {formatINR(l.remaining_paise)} left
              </span>
            </div>
          ))}
        </Panel>
      )}

      <Panel className="flex flex-col gap-2 p-4 sm:p-5">
        <div className="flex items-center justify-between">
          <SectionLabel>Latest</SectionLabel>
          <Link href="/dashboard/finance/bills" className="font-ui text-[13px] font-semibold text-ignite-ink underline-offset-2 hover:underline">
            All bills & requests
          </Link>
        </div>
        {data.recent.length === 0 ? (
          <p className="m-0 font-ui text-[14px] text-ignite-muted">Nothing yet. Requests and bills from staff will show up here.</p>
        ) : (
          data.recent.map((e) => (
            <Link key={e.id} href={`/dashboard/finance/bills/${e.id}`} className="flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-ignite-lavender">
              <span className="w-[72px] flex-none font-ui text-[12px] font-bold text-ignite-muted">{expenseRef(e.ref_no)}</span>
              <span className="min-w-0 flex-1 truncate font-ui text-[14px] text-ignite-ink">
                {e.title} <span className="text-ignite-muted">· {e.submitted_by_name}</span>
              </span>
              <span className="flex-none font-ui text-[14px] tabular-nums text-ignite-ink">{formatINR(e.amount_paise ?? e.estimate_paise)}</span>
              <span className="hidden flex-none sm:inline">
                <StatusBadge status={e.status} />
              </span>
            </Link>
          ))
        )}
      </Panel>
    </div>
  );
}
