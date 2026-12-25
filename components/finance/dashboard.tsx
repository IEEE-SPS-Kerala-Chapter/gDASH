import Link from "next/link";
import { ArrowRight, Plus } from "lucide-react";
import type { DashboardData } from "@/app/actions/finance-reports";
import { BudgetBar, CategoryBudgets, EmptyState, Money, Notice, RowLink, Section, Stat, StatusBadge, Table, Td, When } from "@/components/finance/ui";
import { auditLabel, advanceRef, billRef, entryRef, formatINR, formatINRShort, instructionRef, usedPercent } from "@/lib/finance";

/** Finance → Overview: what each person needs to see first, by their access. */
export function FinanceDashboard({ data }: { data: DashboardData }) {
  const { access: a, budget, mine, owner, admin, settings, money } = data;
  const refunded = money ? -(money.steps.find((x) => x.key === "refunded")?.amount ?? 0) : 0;
  return (
    <div className="flex flex-col gap-4">
      {a.owner && !a.owner_ok && (
        <Notice tone="danger">
          You are the {a.owner === "primary" ? "primary" : "alternate"} Budget Owner. To approve requests and record payments, sign in with two-factor
          authentication: set up an authenticator app on <RowLink href="/dashboard/profile">your profile</RowLink>, then sign out and in again.
        </Notice>
      )}
      {a.requester && !a.submissions_enabled && (
        <Notice tone="warn">
          {a.budget_approved
            ? "New requests are paused for now. You can still submit bills against your approved advances."
            : "Requests open once the budget is approved."}
        </Notice>
      )}
      {(a.super_admin || a.admin) && !settings?.primary_owner_id && (
        <Notice tone="warn">
          No Budget Owner is set yet. {a.super_admin ? <RowLink href="/dashboard/finance/settings">Choose one in Settings</RowLink> : "The Super Admin chooses one in Settings."}
        </Notice>
      )}

      {admin && admin.budgetRequests.length > 0 && (
        <Notice tone="warn">
          <b>
            {admin.budgetRequests.length} request{admin.budgetRequests.length === 1 ? "" : "s"} for extra budget waiting for you
          </b>{" "}
          ({admin.budgetRequests.map((r) => `+${formatINR(r.amount_paise)} for ${r.category}`).join(", ")}).{" "}
          <Link href="/dashboard/finance/budget#budget-requests" className="font-semibold underline">
            Decide on the Budget page
          </Link>
        </Notice>
      )}

      {budget && (
        <Section title={a.lead_committees.length && !a.budget_viewer && !a.super_admin && !a.owner_ok ? "Your committee's budget" : "Budget"}>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Budget" value={formatINRShort(budget.budget)} hint={formatINR(budget.budget)} />
            <Stat label="Actual spend" value={formatINRShort(budget.actual)} hint={`${usedPercent(budget.actual, budget.budget)}% used${refunded ? ` · after ${formatINRShort(refunded)} refunded` : ""}`} />
            <Stat label="Committed" value={formatINRShort(budget.committed)} hint="Approved, not yet spent" tone={budget.committed ? "warn" : undefined} />
            <Stat
              label="Available"
              value={formatINRShort(budget.available)}
              hint={formatINR(budget.available)}
              tone={budget.available < 0 ? "danger" : "success"}
            />
          </div>
          <BudgetBar budgetPaise={budget.budget} spentPaise={budget.actual} committedPaise={budget.committed} />
          {money && money.paidOut > 0 && <MoneyFlowPanel money={money} />}
          <CategoryBudgets categories={budget.categories} totalBudgetPaise={budget.budget} />
          <Link href="/dashboard/finance/budget" className="inline-flex items-center gap-1 self-start font-ui text-[13px] font-semibold text-ignite-magenta">
            Full budget <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </Section>
      )}

      {owner && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="To approve" value={String(owner.advancesToApprove.length + owner.billsToApprove.length)} hint="Advances and vendor bills" tone={owner.advancesToApprove.length + owner.billsToApprove.length ? "warn" : undefined} />
            <Stat label="Bills to verify" value={String(owner.entriesToVerify.length)} hint="Spent against advances" tone={owner.entriesToVerify.length ? "warn" : undefined} />
            <Stat label="Advances outstanding" value={formatINRShort(owner.outstandingAdvancePaise)} hint="Disbursed, not yet accounted" />
            <Stat label="Refunds due" value={formatINRShort(owner.refundDuePaise)} hint="No bills pending on them" tone={owner.refundDuePaise ? "danger" : undefined} />
          </div>
          <Section title="Needs you" actions={<Link href="/dashboard/finance/approvals" className="font-ui text-[13px] font-semibold text-ignite-magenta">All approvals →</Link>}>
            {owner.advancesToApprove.length + owner.billsToApprove.length + owner.entriesToVerify.length + owner.awaitingDispatch.length === 0 && owner.vendorsToVerify === 0 ? (
              <p className="m-0 font-ui text-[14px] text-ignite-muted">Nothing waiting. 🎉</p>
            ) : (
              <ul className="m-0 flex list-none flex-col gap-1.5 p-0 font-ui text-[14px]">
                {owner.advancesToApprove.map((x) => (
                  <li key={x.id}>
                    <RowLink href={`/dashboard/finance/advances/${x.id}`}>{advanceRef(x.ref_no)}</RowLink> cash advance, {formatINR(x.requested_paise)} for {x.beneficiary_name}: approve or return
                  </li>
                ))}
                {owner.billsToApprove.map((x) => (
                  <li key={x.id}>
                    <RowLink href={`/dashboard/finance/bills/${x.id}`}>{billRef(x.ref_no)}</RowLink> {x.vendor_name}, {formatINR(x.gross_paise)}: approve or return
                  </li>
                ))}
                {owner.entriesToVerify.map((x) => (
                  <li key={x.id}>
                    <RowLink href={`/dashboard/finance/advances/${x.advance_id}`}>{entryRef(x.ref_no)}</RowLink> on {advanceRef(x.advance_ref)}: {x.supplier}, {formatINR(x.total_paise)} to verify
                    {x.possible_duplicate && <span className="ml-1 font-semibold text-ignite-danger">(possible duplicate)</span>}
                  </li>
                ))}
                {owner.awaitingDispatch.map((x) => (
                  <li key={x.id}>
                    <RowLink href={x.advance_id ? `/dashboard/finance/advances/${x.advance_id}` : `/dashboard/finance/bills/${x.bill_id}`}>{instructionRef(x.ref_no)}</RowLink> payment email generated: send it to Finance and confirm
                  </li>
                ))}
                {owner.vendorsToVerify > 0 && (
                  <li>
                    <RowLink href="/dashboard/finance/vendors">{owner.vendorsToVerify} vendor{owner.vendorsToVerify === 1 ? "" : "s"}</RowLink> waiting for verification
                  </li>
                )}
              </ul>
            )}
          </Section>
          {owner.paymentsInProgress.length > 0 && (
            <Section title="Payments in progress">
              <Table head={["Request", "Payee", "Amount", "Paid so far", "Status"]}>
                {owner.paymentsInProgress.map((p) => (
                  <tr key={p.id}>
                    <Td>
                      <RowLink href={`/dashboard/finance/${p.kind === "advance" ? "advances" : "bills"}/${p.id}`}>{p.ref}</RowLink>
                    </Td>
                    <Td>{p.who}</Td>
                    <Td right>
                      <Money paise={p.amount_paise} />
                    </Td>
                    <Td right>
                      <Money paise={p.paid_paise} />
                    </Td>
                    <Td>
                      <StatusBadge set="payment" status={p.status} />
                    </Td>
                  </tr>
                ))}
              </Table>
            </Section>
          )}
        </>
      )}

      {mine && (
        <Section
          title="Your requests"
          actions={
            a.submissions_enabled && (
              <>
                <Link href="/dashboard/finance/advances/new" className="inline-flex items-center gap-1.5 rounded-full bg-ignite-primary px-4 py-2 font-ui text-[13px] font-bold text-ignite-on-primary hover:bg-ignite-primary-hover">
                  <Plus className="h-4 w-4" /> Cash advance
                </Link>
                <Link href="/dashboard/finance/bills/new" className="inline-flex items-center gap-1.5 rounded-full border border-ignite-edge/[0.16] px-4 py-2 font-ui text-[13px] font-bold text-ignite-ink hover:bg-ignite-lavender">
                  <Plus className="h-4 w-4" /> Vendor bill
                </Link>
              </>
            )
          }
        >
          {mine.advances.length + mine.bills.length === 0 ? (
            <EmptyState>No requests yet. Ask for a cash advance to spend yourself, or raise a vendor bill for Finance to pay directly.</EmptyState>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Stat label="Approved advances" value={formatINRShort(mine.advances.reduce((s, x) => s + (x.approval_status === "approved" ? x.approved_paise ?? 0 : 0), 0))} />
                <Stat label="Received" value={formatINRShort(mine.advances.reduce((s, x) => s + x.totals.disbursed_paise, 0))} />
                <Stat label="Bills verified" value={formatINRShort(mine.advances.reduce((s, x) => s + x.totals.verified_paise, 0))} />
                <Stat
                  label="Still to account for"
                  value={formatINRShort(mine.advances.filter((x) => x.lifecycle_status !== "closed").reduce((s, x) => s + Math.max(x.totals.outstanding_paise, 0), 0))}
                  tone="warn"
                />
              </div>
              <Table head={["Request", "What for", "Amount", "Approval", "Payment", "Status"]}>
                {mine.advances.slice(0, 8).map((x) => (
                  <tr key={x.id}>
                    <Td>
                      <RowLink href={`/dashboard/finance/advances/${x.id}`}>{advanceRef(x.ref_no)}</RowLink>
                    </Td>
                    <Td className="max-w-[280px] truncate">{x.purpose}</Td>
                    <Td right>
                      <Money paise={x.approved_paise ?? x.requested_paise} />
                    </Td>
                    <Td>
                      <StatusBadge set="approval" status={x.approval_status} />
                    </Td>
                    <Td>
                      <StatusBadge set="payment" status={x.payment_status} />
                    </Td>
                    <Td>
                      <StatusBadge set="lifecycle" status={x.lifecycle_status} />
                    </Td>
                  </tr>
                ))}
                {mine.bills.slice(0, 8).map((x) => (
                  <tr key={x.id}>
                    <Td>
                      <RowLink href={`/dashboard/finance/bills/${x.id}`}>{billRef(x.ref_no)}</RowLink>
                    </Td>
                    <Td className="max-w-[280px] truncate">
                      {x.vendor_name}: {x.purpose}
                    </Td>
                    <Td right>
                      <Money paise={x.gross_paise} />
                    </Td>
                    <Td>
                      <StatusBadge set="approval" status={x.approval_status} />
                    </Td>
                    <Td>
                      <StatusBadge set="payment" status={x.payment_status} />
                    </Td>
                    <Td />
                  </tr>
                ))}
              </Table>
            </>
          )}
        </Section>
      )}

      {admin && (
        <Section title="Administration">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Budget" value={settings?.budget_approved_at ? "Approved" : "Not approved"} hint={settings?.budget_approval_ref ?? undefined} tone={settings?.budget_approved_at ? "success" : "warn"} />
            <Stat label="Revisions" value={String(admin.revisions)} />
            <Stat label="Reallocations" value={String(admin.reallocations)} />
            <Stat label="Access grants" value={String(admin.accessCount)} />
          </div>
          {admin.recentAudit.length > 0 && (
            <ul className="m-0 flex list-none flex-col gap-1 p-0 font-ui text-[13px] text-ignite-ink">
              {admin.recentAudit.map((r) => (
                <li key={r.id} className="flex flex-wrap gap-x-2">
                  <span className="text-ignite-muted">
                    <When value={r.created_at} time />
                  </span>
                  <span className="font-semibold">{r.actor_name ?? "System"}</span>
                  <span>{auditLabel(r.action)}</span>
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}

      {!budget && !owner && !mine && !admin && (a.admin ? (
        <Section title="Finance access">
          <p className="m-0 font-ui text-[14px] text-ignite-ink">
            As an admin you can give people Finance access: requester (raise advances and bills) or budget viewer. Open <RowLink href="/dashboard/finance/settings">Settings</RowLink>.
          </p>
        </Section>
      ) : (
        <EmptyState>Nothing here for you yet.</EmptyState>
      ))}
    </div>
  );
}

/** Paid out by Finance → actual spend, one line per reason they differ. */
function MoneyFlowPanel({ money }: { money: NonNullable<DashboardData["money"]> }) {
  const row = "flex items-baseline justify-between gap-4 px-4 py-2";
  return (
    <details className="group rounded-2xl border border-ignite-edge/[0.08] bg-ignite-surface" open={money.steps.length > 0}>
      <summary className="flex cursor-pointer list-none flex-wrap items-baseline justify-between gap-2 px-4 py-3 font-ui text-[14px]">
        <span className="font-semibold text-ignite-ink">
          Paid out {formatINRShort(money.paidOut)} → actual spend {formatINRShort(money.actual)}
        </span>
        <span className="text-[12px] text-ignite-muted group-open:hidden">Show why they differ</span>
      </summary>
      <dl className="m-0 border-t border-ignite-edge/[0.08] font-ui text-[13px]">
        <div className={row}>
          <dt className="flex flex-col">
            <span className="font-semibold text-ignite-ink">Paid out by Finance</span>
            <span className="text-[12px] text-ignite-muted">
              Advances disbursed {formatINR(money.disbursed)} + vendor bill payments {formatINR(money.billPaid)}
            </span>
          </dt>
          <dd className="m-0 font-semibold tabular-nums text-ignite-ink">{formatINR(money.paidOut)}</dd>
        </div>
        {money.steps.map((st) => (
          <div key={st.key} className={row}>
            <dt className="flex flex-col pl-3">
              <span className="text-ignite-ink">{st.label}</span>
              <span className="text-[12px] text-ignite-muted">{st.hint}</span>
            </dt>
            <dd className={st.amount < 0 ? "m-0 tabular-nums text-ignite-danger" : "m-0 tabular-nums text-ignite-success"}>
              {st.amount < 0 ? "−" : "+"} {formatINR(Math.abs(st.amount))}
            </dd>
          </div>
        ))}
        <div className={`${row} border-t border-ignite-edge/[0.08] bg-ignite-lavender/50`}>
          <dt className="font-bold text-ignite-ink">Actual spend</dt>
          <dd className="m-0 font-bold tabular-nums text-ignite-ink">{formatINR(money.actual)}</dd>
        </div>
      </dl>
    </details>
  );
}
