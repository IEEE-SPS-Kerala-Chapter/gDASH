"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ChevronDown, Lock, LockOpen, Pencil, Plus, Trash2 } from "lucide-react";
import {
  deleteBudgetLine,
  requestReallocation,
  saveBudgetLine,
  setApprovalLimit,
  setBudgetLock,
  setCategoryCommittee,
  type BudgetData,
  type FinLine,
} from "@/app/actions/finance";
import { Field, Panel, SectionLabel, Select, TextArea, TextInput } from "@/components/admin/ui";
import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import { BudgetBar, Modal, MoneyInput, SmallButton } from "@/components/finance/ui";
import { cn } from "@/lib/utils";
import { formatDate, formatDateTime, formatINR, usedPercent } from "@/lib/finance";

/** Finance → Budget: the approved budget, line by line, and where each stands. */
export function BudgetView({ data }: { data: BudgetData }) {
  const router = useRouter();
  const { settings, categories, lines } = data;
  const isSuper = data.callerRole === "super_admin";
  const isAdmin = isSuper || data.callerRole === "admin";
  const locked = Boolean(settings.budget_locked_at);
  const canEditLines = isAdmin && !locked;

  const [open, setOpen] = useState<Set<string>>(new Set());
  const [editLine, setEditLine] = useState<Partial<FinLine> | null>(null);
  const [removing, setRemoving] = useState<FinLine | null>(null);
  const [lockDialog, setLockDialog] = useState(false);
  const [limitDialog, setLimitDialog] = useState(false);
  const [reallocDialog, setReallocDialog] = useState(false);
  const [busy, setBusy] = useState(false);

  const total = lines.reduce((a, l) => a + l.approved_paise, 0);
  const lineLabel = (l: FinLine) => {
    const cat = categories.find((c) => c.id === l.category_id)?.name ?? "";
    return `${cat} · ${l.section && l.section !== cat ? `${l.section} · ` : ""}${l.description}`;
  };

  function toggle(id: string) {
    const next = new Set(open);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setOpen(next);
  }

  async function changeCommittee(categoryId: string, committeeId: string) {
    const res = await setCategoryCommittee(categoryId, committeeId || null);
    if (!res.success) return toast.error(res.error);
    toast.success("Saved. That committee's leads now see these lines in My claims.");
    router.refresh();
  }

  async function remove() {
    if (!removing) return;
    setBusy(true);
    const res = await deleteBudgetLine(removing.id);
    setBusy(false);
    if (!res.success) return toast.error(res.error);
    toast.success("Line removed.");
    setRemoving(null);
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-4">
      <Panel className="flex flex-col gap-3 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-0.5">
            <SectionLabel>Approved budget</SectionLabel>
            <span className="font-display text-[28px] font-bold tabular-nums text-ignite-ink">{formatINR(total)}</span>
            <span className="font-ui text-[13px] text-ignite-muted">
              {categories.length} categories · {lines.length} lines · from &ldquo;IEEE Gignite EVENT BUDGET (Finalised)&rdquo;
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            <SmallButton onClick={() => setReallocDialog(true)}>Move money between lines</SmallButton>
            {isSuper && (
              <SmallButton tone={locked ? "default" : "primary"} onClick={() => setLockDialog(true)}>
                {locked ? "Unlock budget" : "Lock budget"}
              </SmallButton>
            )}
          </div>
        </div>
        <div className="flex flex-col gap-1 font-ui text-[14px]">
          {locked ? (
            <span className="flex items-center gap-1.5 text-ignite-ink-soft">
              <Lock className="h-4 w-4" /> Locked {formatDate(settings.budget_locked_at)}
              {settings.budget_locked_by_name ? ` by ${settings.budget_locked_by_name}` : ""}
              {settings.approval_note ? ` · ${settings.approval_note}` : ""}. Amounts change only through approved reallocations.
            </span>
          ) : (
            <span className="flex items-center gap-1.5 text-ignite-warn">
              <LockOpen className="h-4 w-4" /> Not locked. {isAdmin ? "Check every line against the approved sheet and fix any differences, then the super-admin locks it." : "The super-admin will lock it once it's checked."}
            </span>
          )}
          <span className="text-ignite-muted">
            Approval limit: {formatINR(settings.approval_limit_paise)}. Above it, or past a line&apos;s budget, only the super-admin approves.{" "}
            {isSuper && (
              <button type="button" onClick={() => setLimitDialog(true)} className="font-semibold text-ignite-ink underline underline-offset-2">
                Change
              </button>
            )}
          </span>
        </div>
      </Panel>

      {categories.map((c) => {
        const ls = lines.filter((l) => l.category_id === c.id);
        const sum = (k: keyof FinLine) => ls.reduce((a, l) => a + Number(l[k] ?? 0), 0);
        const budget = sum("budget_paise");
        const spent = sum("spent_paise");
        const committed = sum("committed_paise");
        const remaining = sum("remaining_paise");
        const isOpen = open.has(c.id);
        return (
          <Panel key={c.id} id={`cat-${c.code}`} className="flex flex-col gap-2 p-4 sm:p-5">
            <button type="button" onClick={() => toggle(c.id)} className="flex flex-col gap-2 text-left" aria-expanded={isOpen}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="flex items-center gap-2 font-display text-[18px] font-bold text-ignite-ink">
                  <ChevronDown className={cn("h-4 w-4 transition-transform", !isOpen && "-rotate-90")} />
                  {c.name}
                </span>
                <span className="font-ui text-[14px] tabular-nums text-ignite-muted">
                  {formatINR(spent)} spent · {formatINR(committed)} committed ·{" "}
                  <strong className={remaining < 0 ? "text-ignite-danger" : "text-ignite-ink"}>{formatINR(remaining)} left</strong> of {formatINR(budget)}
                </span>
              </div>
              <BudgetBar budgetPaise={budget} spentPaise={spent} committedPaise={committed} />
            </button>

            {isOpen && (
              <div className="mt-2 flex flex-col gap-3">
                <div className="flex flex-wrap items-center gap-2 font-ui text-[13px] text-ignite-muted">
                  <span>Committee:</span>
                  {isAdmin ? (
                    <Select
                      value={c.committee_id ?? ""}
                      onChange={(e) => changeCommittee(c.id, e.target.value)}
                      className="w-auto py-1.5 text-[13px]"
                      aria-label={`Committee for ${c.name}`}
                    >
                      <option value="">None</option>
                      {data.committees.map((cm) => (
                        <option key={cm.id} value={cm.id}>
                          {cm.name}
                        </option>
                      ))}
                    </Select>
                  ) : (
                    <span className="text-ignite-ink">{data.committees.find((cm) => cm.id === c.committee_id)?.name ?? "None"}</span>
                  )}
                  <span>Its student leads and professionals see these lines in My claims.</span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full min-w-[720px] border-collapse font-ui text-[13px]">
                    <thead>
                      <tr className="text-left text-[11px] uppercase tracking-[0.08em] text-ignite-muted">
                        <th className="py-2 pr-3 font-bold">Line</th>
                        <th className="py-2 pr-3 font-bold">Worked out as</th>
                        <th className="py-2 pr-3 text-right font-bold">Approved</th>
                        <th className="py-2 pr-3 text-right font-bold">Committed</th>
                        <th className="py-2 pr-3 text-right font-bold">Spent</th>
                        <th className="py-2 pr-3 text-right font-bold">Left</th>
                        {canEditLines && <th className="py-2" />}
                      </tr>
                    </thead>
                    <tbody>
                      {ls.map((l) => (
                        <tr key={l.id} className="border-t border-ignite-edge/[0.06] align-top">
                          <td className="py-2 pr-3">
                            <div className="font-semibold text-ignite-ink">
                              {l.section && l.section !== c.name ? <span className="text-ignite-muted">{l.section} · </span> : null}
                              {l.description}
                            </div>
                            {l.details && <div className="max-w-[340px] text-[12px] leading-[1.4] text-ignite-muted">{l.details}</div>}
                          </td>
                          <td className="whitespace-nowrap py-2 pr-3 text-ignite-muted">{workedOut(l)}</td>
                          <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums text-ignite-ink">
                            {formatINR(l.budget_paise)}
                            {l.budget_paise !== l.approved_paise && (
                              <div className="text-[11px] text-ignite-muted">
                                was {formatINR(l.approved_paise)} ({l.budget_paise > l.approved_paise ? "+" : "−"}
                                {formatINR(Math.abs(l.budget_paise - l.approved_paise))})
                              </div>
                            )}
                          </td>
                          <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums text-ignite-ink-soft">{formatINR(l.committed_paise)}</td>
                          <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums text-ignite-ink-soft">{formatINR(l.spent_paise)}</td>
                          <td
                            className={cn(
                              "whitespace-nowrap py-2 pr-3 text-right font-semibold tabular-nums",
                              l.remaining_paise < 0 ? "text-ignite-danger" : usedPercent(l.spent_paise + l.committed_paise, l.budget_paise) >= 80 ? "text-ignite-warn" : "text-ignite-ink",
                            )}
                          >
                            {formatINR(l.remaining_paise)}
                            {l.requested_paise > 0 && <div className="text-[11px] font-normal text-ignite-muted">{formatINR(l.requested_paise)} requested</div>}
                          </td>
                          {canEditLines && (
                            <td className="whitespace-nowrap py-2 text-right">
                              <button type="button" onClick={() => setEditLine(l)} aria-label={`Edit ${l.description}`} className="p-1 text-ignite-muted hover:text-ignite-ink">
                                <Pencil className="h-4 w-4" />
                              </button>
                              <button type="button" onClick={() => setRemoving(l)} aria-label={`Remove ${l.description}`} className="p-1 text-ignite-muted hover:text-ignite-danger">
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {canEditLines && (
                  <SmallButton onClick={() => setEditLine({ category_id: c.id })}>
                    <Plus className="h-4 w-4" /> Add a line to {c.name}
                  </SmallButton>
                )}
              </div>
            )}
          </Panel>
        );
      })}

      {data.reallocations.length > 0 && (
        <Panel className="flex flex-col gap-2 p-4 sm:p-5">
          <SectionLabel>Reallocations</SectionLabel>
          {data.reallocations.map((r) => {
            const from = lines.find((l) => l.id === r.from_line_id);
            const to = lines.find((l) => l.id === r.to_line_id);
            return (
              <div key={r.id} className="flex flex-col gap-0.5 border-t border-ignite-edge/[0.06] pt-2 font-ui text-[14px] first:border-0 first:pt-0">
                <span className="text-ignite-ink">
                  <strong>{formatINR(r.amount_paise)}</strong> from {from ? lineLabel(from) : "?"} to {to ? lineLabel(to) : "?"}
                </span>
                <span className="text-ignite-muted">
                  {r.reason} · {r.requested_by_name} {formatDateTime(r.requested_at)} ·{" "}
                  <span className={r.status === "approved" ? "text-ignite-success" : r.status === "rejected" ? "text-ignite-danger" : "text-ignite-warn"}>
                    {r.status === "pending" ? "Waiting for the super-admin" : `${r.status === "approved" ? "Approved" : "Rejected"} by ${r.decided_by_name ?? "super-admin"}`}
                  </span>
                  {r.decision_note ? ` · ${r.decision_note}` : ""}
                </span>
              </div>
            );
          })}
        </Panel>
      )}

      {editLine && (
        <LineDialog
          line={editLine}
          categories={categories}
          onClose={() => setEditLine(null)}
          onSaved={() => {
            setEditLine(null);
            router.refresh();
          }}
        />
      )}
      {removing && (
        <ConfirmDialog
          title="Remove this budget line?"
          confirmLabel="Remove line"
          busy={busy}
          onConfirm={remove}
          onCancel={() => setRemoving(null)}
        >
          <p className="m-0">
            {removing.description} ({formatINR(removing.approved_paise)}). Only remove it if it isn&apos;t in the approved sheet.
          </p>
        </ConfirmDialog>
      )}
      {lockDialog && <LockDialog locked={locked} onClose={() => setLockDialog(false)} onDone={() => { setLockDialog(false); router.refresh(); }} />}
      {limitDialog && <LimitDialog current={settings.approval_limit_paise} onClose={() => setLimitDialog(false)} onDone={() => { setLimitDialog(false); router.refresh(); }} />}
      {reallocDialog && (
        <ReallocDialog
          lines={lines}
          label={lineLabel}
          isSuper={isSuper}
          onClose={() => setReallocDialog(false)}
          onDone={() => {
            setReallocDialog(false);
            router.refresh();
          }}
        />
      )}
    </div>
  );
}

function workedOut(l: FinLine): string {
  if (l.quantity === null || l.unit_rate_paise === null) return "—";
  const qty = Number.isInteger(l.quantity) ? String(l.quantity) : l.quantity.toFixed(2);
  const parts = [`${qty}${l.unit_label ? ` ${l.unit_label}` : ""} × ${formatINR(l.unit_rate_paise)}`];
  if (l.days && l.days !== 1) parts.push(`× ${l.days} days`);
  if (l.gst_rate) parts.push(`+ ${l.gst_rate}% GST`);
  return parts.join(" ");
}

function LineDialog({
  line,
  categories,
  onClose,
  onSaved,
}: {
  line: Partial<FinLine>;
  categories: BudgetData["categories"];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [categoryId, setCategoryId] = useState(line.category_id ?? categories[0]?.id ?? "");
  const [section, setSection] = useState(line.section ?? "");
  const [description, setDescription] = useState(line.description ?? "");
  const [details, setDetails] = useState(line.details ?? "");
  const [quantity, setQuantity] = useState(line.quantity?.toString() ?? "");
  const [unitLabel, setUnitLabel] = useState(line.unit_label ?? "");
  const [rate, setRate] = useState<number | null>(line.unit_rate_paise ?? null);
  const [days, setDays] = useState(line.days?.toString() ?? "");
  const [gstRate, setGstRate] = useState(line.gst_rate?.toString() ?? "");
  const [approved, setApproved] = useState<number | null>(line.approved_paise ?? null);
  const [busy, setBusy] = useState(false);

  const q = Number(quantity);
  const calc = q > 0 && rate !== null ? Math.round(q * rate * (Number(days) || 1) * (1 + (Number(gstRate) || 0) / 100)) : null;

  async function save() {
    if (approved === null) return toast.error("Enter the approved amount.");
    setBusy(true);
    const res = await saveBudgetLine({
      id: line.id ?? null,
      category_id: categoryId,
      section,
      description,
      details,
      quantity: quantity ? Number(quantity) : null,
      unit_label: unitLabel,
      unit_rate_paise: rate,
      days: days ? Number(days) : null,
      gst_rate: gstRate ? Number(gstRate) : null,
      approved_paise: approved,
    });
    setBusy(false);
    if (!res.success) return toast.error(res.error);
    toast.success("Line saved.");
    onSaved();
  }

  return (
    <Modal title={line.id ? "Edit budget line" : "Add a budget line"} onClose={onClose} busy={busy} wide>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Category">
          <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Section (optional)">
          <TextInput value={section} maxLength={80} onChange={(e) => setSection(e.target.value)} placeholder="e.g. Day 1" />
        </Field>
      </div>
      <Field label="Description">
        <TextInput value={description} maxLength={120} onChange={(e) => setDescription(e.target.value)} />
      </Field>
      <Field label="Details (optional)">
        <TextArea rows={2} maxLength={1000} value={details} onChange={(e) => setDetails(e.target.value)} />
      </Field>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <Field label="Qty">
          <TextInput inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
        </Field>
        <Field label="Unit">
          <TextInput value={unitLabel} maxLength={30} onChange={(e) => setUnitLabel(e.target.value)} placeholder="plates" />
        </Field>
        <Field label="Rate">
          <MoneyInput value={rate} onChange={setRate} ariaLabel="Unit rate" />
        </Field>
        <Field label="Days">
          <TextInput inputMode="decimal" value={days} onChange={(e) => setDays(e.target.value)} placeholder="1" />
        </Field>
        <Field label="GST %">
          <TextInput inputMode="decimal" value={gstRate} onChange={(e) => setGstRate(e.target.value)} placeholder="0" />
        </Field>
      </div>
      <Field
        label="Approved amount"
        hint="As in the approved sheet. This is what spending is checked against."
        trailing={
          calc !== null && calc !== approved ? (
            <button type="button" onClick={() => setApproved(calc)} className="self-start font-ui text-[13px] font-semibold text-ignite-ink underline underline-offset-2">
              Use calculated {formatINR(calc)}
            </button>
          ) : null
        }
      >
        <MoneyInput value={approved} onChange={setApproved} ariaLabel="Approved amount" />
      </Field>
      <div className="flex justify-end gap-2">
        <SmallButton onClick={onClose}>Cancel</SmallButton>
        <SmallButton tone="primary" busy={busy} onClick={save}>
          Save line
        </SmallButton>
      </div>
    </Modal>
  );
}

function LockDialog({ locked, onClose, onDone }: { locked: boolean; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true);
    const res = await setBudgetLock(!locked, note);
    setBusy(false);
    if (!res.success) return toast.error(res.error);
    toast.success(locked ? "Budget unlocked." : "Budget locked.");
    onDone();
  }
  return (
    <Modal title={locked ? "Unlock the budget?" : "Lock the approved budget"} onClose={onClose} busy={busy}>
      <p className="m-0 font-ui text-[14px] text-ignite-ink-soft">
        {locked
          ? "Admins will be able to edit approved amounts again. Only do this to fix a mistake, and lock it again after."
          : "Once locked, approved amounts can only change through reallocations you approve, and the total stays fixed. Check every line matches the approved sheet first."}
      </p>
      {!locked && (
        <Field label="Approval reference (optional)">
          <TextInput value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Approved by the core team on 12 Dec" />
        </Field>
      )}
      <div className="flex justify-end gap-2">
        <SmallButton onClick={onClose}>Cancel</SmallButton>
        <SmallButton tone="primary" busy={busy} onClick={go}>
          {locked ? "Unlock" : "Lock budget"}
        </SmallButton>
      </div>
    </Modal>
  );
}

function LimitDialog({ current, onClose, onDone }: { current: number; onClose: () => void; onDone: () => void }) {
  const [limit, setLimit] = useState<number | null>(current);
  const [busy, setBusy] = useState(false);
  async function go() {
    if (limit === null) return toast.error("Enter an amount.");
    setBusy(true);
    const res = await setApprovalLimit(limit);
    setBusy(false);
    if (!res.success) return toast.error(res.error);
    toast.success("Approval limit saved.");
    onDone();
  }
  return (
    <Modal title="Approval limit" onClose={onClose} busy={busy}>
      <p className="m-0 font-ui text-[14px] text-ignite-ink-soft">
        Finance members and admins can approve requests and bills up to this amount. Above it, only you can.
      </p>
      <MoneyInput value={limit} onChange={setLimit} ariaLabel="Approval limit" />
      <div className="flex justify-end gap-2">
        <SmallButton onClick={onClose}>Cancel</SmallButton>
        <SmallButton tone="primary" busy={busy} onClick={go}>
          Save
        </SmallButton>
      </div>
    </Modal>
  );
}

function ReallocDialog({
  lines,
  label,
  isSuper,
  onClose,
  onDone,
}: {
  lines: FinLine[];
  label: (l: FinLine) => string;
  isSuper: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState<number | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const fromLine = lines.find((l) => l.id === from);

  async function go() {
    if (!from || !to || from === to) return toast.error("Choose two different lines.");
    if (!amount) return toast.error("Enter the amount.");
    setBusy(true);
    const res = await requestReallocation({ fromLineId: from, toLineId: to, amountPaise: amount, reason });
    setBusy(false);
    if (!res.success) return toast.error(res.error);
    toast.success(isSuper ? "Requested. Approve it in Approvals." : "Sent to the super-admin for approval.");
    onDone();
  }

  const options = lines.map((l) => (
    <option key={l.id} value={l.id}>
      {label(l)} ({formatINR(l.remaining_paise)} left)
    </option>
  ));
  return (
    <Modal title="Move money between lines" onClose={onClose} busy={busy} wide>
      <p className="m-0 font-ui text-[14px] text-ignite-ink-soft">
        The total budget doesn&apos;t change. The super-admin approves every move, and it&apos;s kept in the history.
      </p>
      <Field label="From (has money left)">
        <Select value={from} onChange={(e) => setFrom(e.target.value)}>
          <option value="">Choose…</option>
          {options}
        </Select>
      </Field>
      <Field label="To (needs more)">
        <Select value={to} onChange={(e) => setTo(e.target.value)}>
          <option value="">Choose…</option>
          {options}
        </Select>
      </Field>
      <Field label="Amount" hint={fromLine ? `${formatINR(fromLine.remaining_paise)} left on the source line.` : undefined}>
        <MoneyInput value={amount} onChange={setAmount} ariaLabel="Amount to move" />
      </Field>
      <Field label="Why">
        <TextArea rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Headcount went up to 230 for lunch" />
      </Field>
      <div className="flex justify-end gap-2">
        <SmallButton onClick={onClose}>Cancel</SmallButton>
        <SmallButton tone="primary" busy={busy} onClick={go}>
          Request move
        </SmallButton>
      </div>
    </Modal>
  );
}
