"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, CheckCircle2, Plus, Trash2 } from "lucide-react";
import { decideBudgetRequest, requestBudget, withdrawBudgetRequest, type BudgetRequest } from "@/app/actions/finance-budget-requests";
import type { FinCategory, FinLine } from "@/app/actions/finance";
import { Field, Select, TextArea } from "@/components/admin/ui";
import { NoteModal } from "@/components/finance/common";
import { Modal, Money, MoneyInput, Notice, RowLink, Section, SmallButton, StatusBadge, When } from "@/components/finance/ui";
import { advanceRef, billRef, budgetRequestRef, formatINR } from "@/lib/finance";

/**
 * Over-budget handling (Budget Owner ↔ Super Admin). A requester may ask
 * for any amount; the Budget Owner sees how much is outside the budget,
 * asks the Super Admin for extra, and approves once the subcategory covers it.
 */

const targetRef = (r: BudgetRequest) => (r.target === "advance" ? advanceRef(r.target_ref_no) : billRef(r.target_ref_no));
const targetHref = (r: BudgetRequest) => `/dashboard/finance/${r.target === "advance" ? "advances" : "bills"}/${r.target_id}`;

/** How far a request is over its subcategory's available budget (0 when it fits). */
export function overBudget(amountPaise: number, availablePaise: number | null): number {
  if (availablePaise === null) return 0;
  return Math.max(0, amountPaise - availablePaise);
}

/**
 * The budget check on an advance or bill waiting for a decision: allocated,
 * available, this request and the amount outside the budget, plus the ask
 * to the Super Admin.
 */
export function BudgetCheck({
  target,
  id,
  amountPaise,
  amountLabel,
  lineText,
  lineBudgetPaise,
  availablePaise,
  requests,
  canAsk,
  isSuperAdmin,
  title,
}: {
  target: "advance" | "bill";
  id: string;
  amountPaise: number;
  amountLabel: string;
  lineText: string;
  lineBudgetPaise: number | null;
  availablePaise: number | null;
  requests: BudgetRequest[];
  canAsk: boolean;
  isSuperAdmin: boolean;
  title: string;
}) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [withdrawing, setWithdrawing] = useState<BudgetRequest | null>(null);
  if (availablePaise === null) return null;
  const over = overBudget(amountPaise, availablePaise);
  const pending = requests.find((r) => r.status === "pending");
  const usedElsewhere = lineBudgetPaise !== null ? lineBudgetPaise - availablePaise : null;

  return (
    <Section title="Budget check">
      <div
        className={
          over
            ? "flex flex-col gap-3 rounded-2xl border border-ignite-danger/40 bg-ignite-danger/[0.06] p-4"
            : "flex flex-col gap-3 rounded-2xl border border-ignite-success/30 bg-ignite-success/[0.06] p-4"
        }
      >
        <div className="flex items-start gap-2.5">
          {over ? <AlertTriangle className="mt-0.5 h-5 w-5 flex-none text-ignite-danger" /> : <CheckCircle2 className="mt-0.5 h-5 w-5 flex-none text-ignite-success" />}
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className={over ? "font-display text-[16px] font-bold text-ignite-danger" : "font-display text-[16px] font-bold text-ignite-success"}>
              {over ? `${formatINR(over)} is outside the budget` : "Within the budget"}
            </span>
            <span className="font-ui text-[13px] text-ignite-muted">{lineText}</span>
          </div>
        </div>
        <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-2 font-ui text-[13px] sm:grid-cols-4">
          {lineBudgetPaise !== null && <Fig k="Allocated to this subcategory" v={lineBudgetPaise} />}
          {usedElsewhere !== null && <Fig k="Already committed or spent" v={usedElsewhere} />}
          <Fig k="Available now" v={availablePaise} danger={availablePaise < 0} />
          <Fig k={amountLabel} v={amountPaise} />
          {over > 0 && (
            <div className="col-span-2 flex items-center justify-between gap-3 rounded-xl bg-ignite-danger px-3 py-2 text-white sm:col-span-4">
              <dt className="font-semibold">Out of budget</dt>
              <dd className="m-0 font-display text-[18px] font-bold tabular-nums">{formatINR(over)}</dd>
            </div>
          )}
          {!over && (
            <div className="col-span-2 font-ui text-[13px] text-ignite-muted sm:col-span-4">
              {formatINR(availablePaise - amountPaise)} stays available after approving it.
            </div>
          )}
        </dl>
        {over > 0 && !pending && (
          <p className="m-0 font-ui text-[13px] text-ignite-ink">
            {target === "advance"
              ? `You can approve up to ${formatINR(Math.max(availablePaise, 0))} now, or ask the Super Admin for the extra ${formatINR(over)} first.`
              : `A vendor bill is approved in full, so the subcategory must cover it. Ask the Super Admin for the extra ${formatINR(over)}, or return or reject the bill.`}
          </p>
        )}
      </div>

      {requests.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {requests.map((r) => (
            <li key={r.id} className="flex flex-col gap-1 rounded-xl border border-ignite-edge/[0.08] px-3 py-2.5 font-ui text-[13px]">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-ignite-ink">{budgetRequestRef(r.ref_no)}</span>
                <span className="text-ignite-ink">asked {formatINR(r.amount_paise)}</span>
                <StatusBadge set="budget_request" status={r.status} />
                <span className="text-ignite-muted">
                  {r.requested_by_name ?? "—"}, <When value={r.requested_at} time />
                </span>
              </div>
              <span className="text-ignite-muted">{r.reason}</span>
              {r.status === "approved" && (
                <span className="text-ignite-success">
                  {formatINR(r.granted_paise ?? 0)} added by {r.decided_by_name ?? "Super Admin"}
                  {r.sources.length > 0 && `: ${r.sources.map((s) => `${formatINR(s.amount_paise)} ${s.from_label ? `moved from ${s.from_label}` : "as a budget increase"}`).join("; ")}`}.
                </span>
              )}
              {(r.status === "rejected" || r.status === "withdrawn") && r.decision_note && <span className="text-ignite-muted">Note: {r.decision_note}</span>}
              {r.status === "pending" && canAsk && (
                <div>
                  <SmallButton onClick={() => setWithdrawing(r)}>Withdraw this ask</SmallButton>
                </div>
              )}
              {r.status === "pending" && isSuperAdmin && (
                <div>
                  <Link href="/dashboard/finance/budget#budget-requests" className="font-semibold text-ignite-magenta">
                    Decide on the Budget page →
                  </Link>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {canAsk && over > 0 && !pending && (
        <div>
          <SmallButton tone="primary" onClick={() => setAsking(true)}>
            Ask Super Admin for {formatINR(over)} extra
          </SmallButton>
        </div>
      )}
      {pending && over > 0 && (
        <Notice tone="warn">Waiting for the Super Admin to add budget. You&apos;ll get a notification when they decide.</Notice>
      )}

      {asking && (
        <AskModal
          suggested={over}
          defaultReason={`For ${target === "advance" ? "cash advance" : "vendor bill"}: ${title}`.slice(0, 900)}
          onClose={() => setAsking(false)}
          onSubmit={async (amountPaise, reason) => {
            const res = await requestBudget({ target, id, amountPaise, reason });
            if (!res.success) {
              toast.error(res.error);
              return false;
            }
            toast.success("Sent to the Super Admin.");
            setAsking(false);
            router.refresh();
            return true;
          }}
        />
      )}
      {withdrawing && (
        <NoteModal
          title="Withdraw the ask for extra budget"
          label="Note (optional)"
          confirmLabel="Withdraw"
          required={false}
          onClose={() => setWithdrawing(null)}
          onSubmit={async (note) => {
            const res = await withdrawBudgetRequest(withdrawing.id, note);
            if (!res.success) {
              toast.error(res.error);
              return false;
            }
            toast.success("Withdrawn.");
            setWithdrawing(null);
            router.refresh();
            return true;
          }}
        />
      )}
    </Section>
  );
}

function Fig({ k, v, danger }: { k: string; v: number; danger?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col">
      <dt className="text-ignite-muted">{k}</dt>
      <dd className={danger ? "m-0 font-semibold tabular-nums text-ignite-danger" : "m-0 font-semibold tabular-nums text-ignite-ink"}>{formatINR(v)}</dd>
    </div>
  );
}

function AskModal({
  suggested,
  defaultReason,
  onClose,
  onSubmit,
}: {
  suggested: number;
  defaultReason: string;
  onClose: () => void;
  onSubmit: (amountPaise: number, reason: string) => Promise<boolean>;
}) {
  const [amount, setAmount] = useState<number | null>(suggested);
  const [reason, setReason] = useState(defaultReason);
  const [busy, setBusy] = useState(false);
  return (
    <Modal title="Ask the Super Admin for extra budget" onClose={onClose} busy={busy}>
      <Field label="Extra amount" hint={`${formatINR(suggested)} is what's outside the budget for this request.`}>
        <MoneyInput value={amount} onChange={setAmount} />
      </Field>
      <Field label="Why it's needed">
        <TextArea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={1000} />
      </Field>
      <div className="flex justify-end gap-2">
        <SmallButton onClick={onClose} disabled={busy}>
          Cancel
        </SmallButton>
        <SmallButton
          tone="primary"
          busy={busy}
          disabled={!amount || reason.trim().length < 5}
          onClick={async () => {
            setBusy(true);
            await onSubmit(amount!, reason);
            setBusy(false);
          }}
        >
          Send to Super Admin
        </SmallButton>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Budget page: the list of asks, and the Super Admin's decision.
// ---------------------------------------------------------------------------

export function BudgetRequestsSection({
  requests,
  lines,
  categories,
  isSuperAdmin,
}: {
  requests: BudgetRequest[];
  lines: FinLine[];
  categories: FinCategory[];
  isSuperAdmin: boolean;
}) {
  const [deciding, setDeciding] = useState<BudgetRequest | null>(null);
  const [showAll, setShowAll] = useState(false);
  const pending = requests.filter((r) => r.status === "pending");
  const shown = showAll ? requests : pending;
  return (
    <div id="budget-requests" className="scroll-mt-24">
      <Section
        title={`Requests for extra budget${pending.length ? ` (${pending.length} waiting)` : ""}`}
        actions={
          requests.length > pending.length && (
            <SmallButton onClick={() => setShowAll(!showAll)}>{showAll ? "Only waiting" : `Show all (${requests.length})`}</SmallButton>
          )
        }
      >
        {!shown.length ? (
          <p className="m-0 font-ui text-[14px] text-ignite-muted">
            {requests.length ? "Nothing waiting." : "No requests for extra budget yet. The Budget Owner asks here when a request is over its subcategory's budget."}
          </p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
            {shown.map((r) => {
              const over = Math.max(0, r.target_amount_paise - r.line_available_paise);
              return (
                <li key={r.id} className="flex flex-col gap-2 rounded-2xl border border-ignite-edge/[0.08] p-3.5 font-ui text-[13px]">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-display text-[15px] font-bold text-ignite-ink">{budgetRequestRef(r.ref_no)}</span>
                    <StatusBadge set="budget_request" status={r.status} />
                    <span className="text-ignite-muted">
                      by {r.requested_by_name ?? "—"}, <When value={r.requested_at} time />
                    </span>
                  </div>
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <span className="font-display text-[18px] font-bold text-ignite-danger">+{formatINR(r.amount_paise)}</span>
                    <span className="text-ignite-ink">
                      for <b>{r.category}</b> · {r.line_label}
                    </span>
                  </div>
                  <span className="text-ignite-ink">
                    <RowLink href={targetHref(r)}>{targetRef(r)}</RowLink> {r.target_title} · <Money paise={r.target_amount_paise} />
                  </span>
                  <span className="text-ignite-muted">{r.reason}</span>
                  {r.status === "pending" && (
                    <span className="text-ignite-muted">
                      Subcategory now: allocated {formatINR(r.line_budget_paise)}, available {formatINR(r.line_available_paise)}
                      {over > 0 ? <b className="text-ignite-danger"> · still {formatINR(over)} short</b> : <b className="text-ignite-success"> · now covers the request</b>}
                    </span>
                  )}
                  {r.status === "approved" && (
                    <span className="text-ignite-success">
                      {formatINR(r.granted_paise ?? 0)} added by {r.decided_by_name ?? "—"}: {r.sources.map((s) => `${formatINR(s.amount_paise)} ${s.from_label ? `from ${s.from_label}` : "increase"}`).join("; ")}
                    </span>
                  )}
                  {r.decision_note && r.status !== "pending" && <span className="text-ignite-muted">Note: {r.decision_note}</span>}
                  {r.status === "pending" && isSuperAdmin && (
                    <div>
                      <SmallButton tone="primary" onClick={() => setDeciding(r)}>
                        Decide
                      </SmallButton>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Section>
      {deciding && <DecideModal request={deciding} lines={lines} categories={categories} onClose={() => setDeciding(null)} />}
    </div>
  );
}

type Source = { fromLineId: string; amountPaise: number | null };

function DecideModal({ request: r, lines, categories, onClose }: { request: BudgetRequest; lines: FinLine[]; categories: FinCategory[]; onClose: () => void }) {
  const router = useRouter();
  const [mode, setMode] = useState<"approve" | "reject">("approve");
  // "" = increase the budget; otherwise a subcategory to move money from.
  const [sources, setSources] = useState<Source[]>([{ fromLineId: "", amountPaise: r.amount_paise }]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const total = sources.reduce((a, s) => a + (s.amountPaise ?? 0), 0);
  const lineAvail = new Map(lines.map((l) => [l.id, l.available_paise]));
  const movedFrom = (id: string) => sources.filter((s) => s.fromLineId === id).reduce((a, s) => a + (s.amountPaise ?? 0), 0);
  const tooMuch = sources.some((s) => s.fromLineId && movedFrom(s.fromLineId) > (lineAvail.get(s.fromLineId) ?? 0));
  const afterAvail = r.line_available_paise + total;
  const stillShort = Math.max(0, r.target_amount_paise - afterAvail);
  const set = (i: number, patch: Partial<Source>) => setSources(sources.map((s, j) => (j === i ? { ...s, ...patch } : s)));

  async function submit() {
    setBusy(true);
    const res = await decideBudgetRequest({
      id: r.id,
      decision: mode,
      note,
      sources: mode === "approve" ? sources.map((s) => ({ fromLineId: s.fromLineId || null, amountPaise: s.amountPaise ?? 0 })) : [],
    });
    setBusy(false);
    if (!res.success) return toast.error(res.error);
    toast.success(mode === "approve" ? "Budget added. The Budget Owner has been told." : "Refused. The Budget Owner has been told.");
    onClose();
    router.refresh();
  }

  return (
    <Modal title={`${budgetRequestRef(r.ref_no)}: extra budget for ${r.category} · ${r.line_label}`} onClose={onClose} busy={busy} wide>
      <Notice tone="warn">
        The Budget Owner asks for <b>{formatINR(r.amount_paise)}</b> more for {targetRef(r)} ({formatINR(r.target_amount_paise)}). The subcategory has {formatINR(r.line_budget_paise)} allocated
        and {formatINR(r.line_available_paise)} available. Reason: {r.reason}
      </Notice>
      <div className="flex gap-2">
        <SmallButton tone={mode === "approve" ? "primary" : "default"} onClick={() => setMode("approve")}>
          Add budget
        </SmallButton>
        <SmallButton tone={mode === "reject" ? "danger" : "default"} onClick={() => setMode("reject")}>
          Refuse
        </SmallButton>
      </div>

      {mode === "approve" && (
        <div className="flex flex-col gap-2.5">
          <p className="m-0 font-ui text-[13px] text-ignite-muted">
            Increase the budget (the total goes up), move money from other subcategories (the total stays the same), or combine both.
          </p>
          {sources.map((s, i) => (
            <div key={i} className="flex flex-col gap-2 rounded-xl border border-ignite-edge/[0.08] p-3 sm:flex-row sm:items-end">
              <Field label={i === 0 ? "Where it comes from" : "And from"}>
                <Select value={s.fromLineId} onChange={(e) => set(i, { fromLineId: e.target.value })}>
                  <option value="">Increase the budget</option>
                  {categories.map((c) => (
                    <optgroup key={c.id} label={`Move from ${c.name}`}>
                      {lines
                        .filter((l) => l.category_id === c.id && l.id !== r.line_id && l.available_paise > 0)
                        .map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.description} ({formatINR(l.available_paise)} available)
                          </option>
                        ))}
                    </optgroup>
                  ))}
                </Select>
              </Field>
              <Field label="Amount">
                <MoneyInput value={s.amountPaise} onChange={(p) => set(i, { amountPaise: p })} />
              </Field>
              {sources.length > 1 && (
                <button type="button" aria-label="Remove" onClick={() => setSources(sources.filter((_, j) => j !== i))} className="mb-2.5 self-end text-ignite-muted hover:text-ignite-danger">
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>
          ))}
          <div>
            <SmallButton onClick={() => setSources([...sources, { fromLineId: "", amountPaise: null }])}>
              <Plus className="h-3.5 w-3.5" /> Add another source
            </SmallButton>
          </div>
          <Notice tone={tooMuch ? "danger" : stillShort ? "warn" : "success"}>
            {tooMuch
              ? "You're moving more than a subcategory has available."
              : `Adds ${formatINR(total)}${total !== r.amount_paise ? ` (asked: ${formatINR(r.amount_paise)})` : ""}. ${r.category} · ${r.line_label} will have ${formatINR(afterAvail)} available${
                  stillShort ? `, still ${formatINR(stillShort)} short of the request.` : ", enough to approve the request."
                }`}
          </Notice>
        </div>
      )}

      <Field label={mode === "reject" ? "Why it's refused (the Budget Owner sees this)" : "Note (optional)"}>
        <TextArea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={1000} />
      </Field>
      <div className="flex justify-end gap-2">
        <SmallButton onClick={onClose} disabled={busy}>
          Cancel
        </SmallButton>
        <SmallButton
          tone={mode === "approve" ? "primary" : "danger"}
          busy={busy}
          disabled={mode === "approve" ? !total || tooMuch || sources.some((s) => !s.amountPaise) : note.trim().length < 3}
          onClick={submit}
        >
          {mode === "approve" ? `Add ${formatINR(total)}` : "Refuse"}
        </SmallButton>
      </div>
    </Modal>
  );
}
