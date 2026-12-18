"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, ArrowLeft } from "lucide-react";
import { cancelExpense, decideExpense, markPaid, saveExpense, submitBill, type ExpenseDetail } from "@/app/actions/finance";
import { Field, Panel, PrimaryButton, SectionLabel, Select, TextArea, TextInput } from "@/components/admin/ui";
import { BudgetBar, Modal, Money, MoneyInput, SmallButton, StatusBadge } from "@/components/finance/ui";
import { FileList, FileUploader } from "@/components/finance/files";
import { ExpenseForm } from "@/components/finance/expense-form";
import {
  EXPENSE_STATUS,
  PAID_BY_LABELS,
  PAYMENT_MODES,
  PAYMENT_MODE_LABELS,
  expenseRef,
  formatDate,
  formatDateTime,
  formatINR,
  gstFromInclusive,
  todayIst,
  type ExpenseStatus,
  type PaidBy,
} from "@/lib/finance";

const OPEN: ExpenseStatus[] = ["requested", "approved", "submitted", "needs_changes"];

export function ExpenseDetailView({ data, backHref }: { data: ExpenseDetail; backHref: string }) {
  const router = useRouter();
  const { expense: e, files, events, line, isFinance, callerId, callerRole } = data;
  const isOwner = e.submitted_by === callerId;
  const [editing, setEditing] = useState(false);
  const [dialog, setDialog] = useState<null | "return" | "reject" | "cancel" | "bill" | "pay">(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const refresh = () => router.refresh();

  const amount = e.amount_paise ?? e.estimate_paise ?? 0;
  const canDecide = isFinance && !isOwner && (e.status === "requested" || e.status === "submitted");
  const canEdit = (isOwner || isFinance) && ["requested", "submitted", "needs_changes"].includes(e.status);
  const canAddBill = (isOwner || isFinance) && e.status === "approved";
  const canCancel =
    (isOwner || isFinance) && (OPEN.includes(e.status) || (e.status === "verified" && callerRole === "super_admin"));
  const canPay = isFinance && e.status === "verified" && !(e.paid_by === "self" && isOwner);
  const canReclassify = isFinance && (e.status === "approved" || e.status === "verified" || e.status === "requested" || e.status === "submitted");
  const canUpload = isFinance ? !["rejected", "cancelled"].includes(e.status) : isOwner && OPEN.includes(e.status);
  const overLimit = data.approvalLimitPaise !== null && amount > data.approvalLimitPaise;
  const lineUsedOther = line ? line.committed_paise + line.spent_paise - (["approved", "submitted", "verified", "paid"].includes(e.status) ? amount : 0) : 0;
  const overBudget = line ? lineUsedOther + amount > line.budget_paise : false;
  const needsSuper = (overLimit || overBudget) && callerRole !== "super_admin";

  async function decide(decision: "approve" | "return" | "reject") {
    setBusy(true);
    const res = await decideExpense(e.id, decision, note);
    setBusy(false);
    if (!res.success) return toast.error(res.error, { duration: 8000 });
    toast.success(
      decision === "approve" ? (res.status === "approved" ? "Approved: they can go ahead." : res.status === "paid" ? "Accepted and settled from the advance." : "Bill verified. It's ready to pay.") : decision === "return" ? "Sent back with your note." : "Rejected.",
    );
    setDialog(null);
    setNote("");
    refresh();
  }

  async function cancel() {
    setBusy(true);
    const res = await cancelExpense(e.id, note);
    setBusy(false);
    if (!res.success) return toast.error(res.error);
    toast.success("Cancelled.");
    setDialog(null);
    refresh();
  }

  async function setLine(lineId: string) {
    setBusy(true);
    const res = await saveExpense(e.id, {
      title: e.title,
      notes: e.notes ?? "",
      category_id: data.picks.lines.find((l) => l.id === lineId)?.category_id ?? e.category_id,
      line_id: lineId || null,
      committee_id: e.committee_id,
      vendor_id: e.vendor_id,
      vendor_name: e.vendor_name ?? "",
      estimate_paise: e.estimate_paise,
      amount_paise: e.amount_paise,
      gst_paise: e.gst_paise,
      bill_no: e.bill_no ?? "",
      bill_date: e.bill_date ?? "",
      paid_by: e.paid_by,
      advance_id: e.advance_id,
    });
    setBusy(false);
    if (!res.success) return toast.error(res.error);
    toast.success("Budget line saved.");
    refresh();
  }

  if (editing) {
    return (
      <Panel className="flex flex-col gap-4 p-5 sm:p-6">
        <h2 className="m-0 font-display text-[20px] font-bold text-ignite-ink">Edit {expenseRef(e.ref_no)}</h2>
        <ExpenseForm
          existing={e}
          picks={data.picks}
          advances={data.advances}
          vendors={data.vendors}
          isFinance={isFinance}
          onSaved={() => {
            setEditing(false);
            refresh();
          }}
          onCancel={() => setEditing(false)}
        />
      </Panel>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <Link href={backHref} className="flex items-center gap-1.5 self-start font-ui text-[14px] font-semibold text-ignite-muted hover:text-ignite-ink">
        <ArrowLeft className="h-4 w-4" /> Back
      </Link>

      <Panel className="flex flex-col gap-4 p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <span className="font-ui text-[13px] font-bold tracking-[0.06em] text-ignite-muted">{expenseRef(e.ref_no)}</span>
            <h2 className="m-0 font-display text-[22px] font-bold leading-tight text-ignite-ink">{e.title}</h2>
            <span className="font-ui text-[14px] text-ignite-muted">
              {e.submitted_by_name} · {formatDateTime(e.created_at)}
            </span>
          </div>
          <div className="flex flex-col items-end gap-1.5">
            <Money paise={amount} className="font-display text-[26px] font-bold text-ignite-ink" />
            <span className="font-ui text-[12px] text-ignite-muted">{e.amount_paise !== null ? "Bill total" : "Estimate"}</span>
            <StatusBadge status={e.status} />
          </div>
        </div>

        <p className="m-0 rounded-xl bg-ignite-lavender/70 px-3 py-2 font-ui text-[14px] text-ignite-ink-soft">{EXPENSE_STATUS[e.status].hint}</p>

        {e.over_budget && (
          <p className="m-0 flex items-center gap-2 font-ui text-[14px] font-semibold text-ignite-danger">
            <AlertTriangle className="h-4 w-4" /> Approved over the line&apos;s budget by the super-admin.
          </p>
        )}

        <dl className="m-0 grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
          <Item label="Category">{e.category_name}</Item>
          <Item label="Budget line">
            {canReclassify ? (
              <Select value={e.line_id ?? ""} onChange={(ev) => setLine(ev.target.value)} disabled={busy} className="py-2 text-[14px]">
                {!e.line_id && <option value="">Choose a line…</option>}
                {data.picks.categories.map((c) => (
                  <optgroup key={c.id} label={c.name}>
                    {data.picks.lines
                      .filter((l) => l.category_id === c.id)
                      .map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.section && l.section !== l.description ? `${l.section} · ` : ""}
                          {l.description}
                        </option>
                      ))}
                  </optgroup>
                ))}
              </Select>
            ) : (
              e.line_label ?? <span className="text-ignite-warn">Finance will choose</span>
            )}
          </Item>
          <Item label="Vendor">{e.vendor_name || "—"}</Item>
          {e.estimate_paise !== null && <Item label="Estimate">{formatINR(e.estimate_paise)}</Item>}
          {e.amount_paise !== null && (
            <Item label="Bill total">
              {formatINR(e.amount_paise)}
              {e.gst_paise ? <span className="text-ignite-muted"> (GST {formatINR(e.gst_paise)})</span> : null}
            </Item>
          )}
          {(e.bill_no || e.bill_date) && (
            <Item label="Bill">
              {e.bill_no || "No number"} · {formatDate(e.bill_date)}
            </Item>
          )}
          {e.amount_paise !== null && (
            <Item label="Who pays">
              {isFinance && e.paid_by === "self" ? `${e.submitted_by_name} paid: reimburse them` : PAID_BY_LABELS[e.paid_by]}
            </Item>
          )}
          {e.status === "paid" && (
            <Item label="Payment">
              {PAYMENT_MODE_LABELS[e.payment_mode ?? ""] ?? e.payment_mode} {e.payment_ref ? `· ${e.payment_ref}` : ""} · {formatDate(e.paid_on)}
            </Item>
          )}
          {e.notes && (
            <div className="sm:col-span-2">
              <Item label="Notes">
                <span className="whitespace-pre-wrap">{e.notes}</span>
              </Item>
            </div>
          )}
        </dl>

        {isFinance && line && (
          <div className="flex flex-col gap-2 rounded-2xl border border-ignite-edge/[0.08] px-4 py-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2 font-ui text-[13px]">
              <span className="font-bold text-ignite-ink">This line</span>
              <span className="text-ignite-muted">
                Budget {formatINR(line.budget_paise)} · Spent {formatINR(line.spent_paise)} · Committed {formatINR(line.committed_paise)} ·{" "}
                <strong className={line.remaining_paise < 0 ? "text-ignite-danger" : "text-ignite-ink"}>Left {formatINR(line.remaining_paise)}</strong>
              </span>
            </div>
            <BudgetBar budgetPaise={line.budget_paise} spentPaise={line.spent_paise} committedPaise={line.committed_paise} />
            {canDecide && (overBudget || overLimit) && (
              <p className="m-0 font-ui text-[13px] font-semibold text-ignite-danger">
                {overBudget ? `Approving this takes the line over budget by ${formatINR(lineUsedOther + amount - line.budget_paise)}. ` : ""}
                {overLimit ? `It's above the ${formatINR(data.approvalLimitPaise)} approval limit. ` : ""}
                {needsSuper ? "Only the super-admin can approve it." : "You can approve it as super-admin."}
              </p>
            )}
          </div>
        )}

        {/* Actions */}
        <div className="flex flex-wrap gap-2">
          {canDecide && (
            <>
              <SmallButton tone="success" busy={busy} onClick={() => decide("approve")} disabled={!e.line_id}>
                {e.status === "requested" ? "Approve spend" : "Verify bill"}
              </SmallButton>
              <SmallButton onClick={() => setDialog("return")}>Send back</SmallButton>
              <SmallButton tone="danger" onClick={() => setDialog("reject")}>
                Reject
              </SmallButton>
            </>
          )}
          {canAddBill && (
            <SmallButton tone="primary" onClick={() => setDialog("bill")}>
              Add the bill
            </SmallButton>
          )}
          {canPay && (
            <SmallButton tone="primary" onClick={() => setDialog("pay")}>
              Mark paid
            </SmallButton>
          )}
          {canEdit && <SmallButton onClick={() => setEditing(true)}>Edit</SmallButton>}
          {canCancel && (
            <SmallButton tone="danger" onClick={() => setDialog("cancel")}>
              Cancel it
            </SmallButton>
          )}
        </div>
        {canDecide && !e.line_id && <p className="m-0 font-ui text-[13px] text-ignite-warn">Choose the budget line above before approving.</p>}
        {isFinance && isOwner && (e.status === "requested" || e.status === "submitted") && (
          <p className="m-0 font-ui text-[13px] text-ignite-muted">You submitted this, so another finance member or admin has to approve it.</p>
        )}
      </Panel>

      <Panel className="flex flex-col gap-3 p-5 sm:p-6">
        <SectionLabel>Documents</SectionLabel>
        {e.amount_paise !== null && !files.some((f) => f.kind === "bill") && (
          <p className="m-0 flex items-center gap-2 font-ui text-[14px] font-semibold text-ignite-warn">
            <AlertTriangle className="h-4 w-4" /> No bill attached yet. It can&apos;t be verified without one.
          </p>
        )}
        <FileList
          files={files}
          duplicates={data.duplicates}
          onChanged={refresh}
          canRemove={(f) => OPEN.includes(e.status) && (isFinance || f.uploaded_by === callerId)}
        />
        {canUpload && (
          <FileUploader
            to={{ target: "expense", targetId: e.id }}
            defaultKind={e.status === "verified" || e.status === "paid" ? "payment_proof" : e.status === "requested" ? "quote" : "bill"}
            onUploaded={refresh}
          />
        )}
      </Panel>

      <Panel className="flex flex-col gap-3 p-5 sm:p-6">
        <SectionLabel>History</SectionLabel>
        <ol className="m-0 flex list-none flex-col gap-3 p-0">
          {events.map((ev) => (
            <li key={ev.id} className="flex gap-3">
              <span className="mt-1.5 h-2 w-2 flex-none rounded-full bg-ignite-primary" />
              <div className="flex flex-col">
                <span className="font-ui text-[14px] text-ignite-ink">
                  <strong>{ev.from_status === ev.to_status ? ev.note ?? "Updated" : EXPENSE_STATUS[ev.to_status as ExpenseStatus]?.label ?? ev.to_status}</strong>
                  {ev.actor_name ? ` · ${ev.actor_name}` : ""}
                </span>
                {ev.note && ev.from_status !== ev.to_status && <span className="font-ui text-[14px] text-ignite-ink-soft">{ev.note}</span>}
                <span className="font-ui text-[12px] text-ignite-muted">{formatDateTime(ev.created_at)}</span>
              </div>
            </li>
          ))}
        </ol>
      </Panel>

      {(dialog === "return" || dialog === "reject" || dialog === "cancel") && (
        <Modal
          title={dialog === "return" ? "Send back for changes" : dialog === "reject" ? "Reject" : "Cancel this"}
          onClose={() => setDialog(null)}
          busy={busy}
        >
          <Field label={dialog === "cancel" ? "Reason (optional)" : "Note to the submitter"}>
            <TextArea
              rows={3}
              maxLength={500}
              value={note}
              onChange={(ev) => setNote(ev.target.value)}
              placeholder={dialog === "return" ? "e.g. The bill photo is blurry; add a clearer one." : ""}
              autoFocus
            />
          </Field>
          <div className="flex justify-end gap-2">
            <SmallButton onClick={() => setDialog(null)}>Close</SmallButton>
            <SmallButton
              tone={dialog === "return" ? "primary" : "danger"}
              busy={busy}
              disabled={dialog !== "cancel" && !note.trim()}
              onClick={() => (dialog === "cancel" ? cancel() : decide(dialog))}
            >
              {dialog === "return" ? "Send back" : dialog === "reject" ? "Reject" : "Cancel it"}
            </SmallButton>
          </div>
        </Modal>
      )}

      {dialog === "bill" && (
        <AddBillDialog
          expense={e}
          isFinance={isFinance}
          advances={data.advances}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            refresh();
          }}
        />
      )}

      {dialog === "pay" && (
        <MarkPaidDialog
          ids={[e.id]}
          totalPaise={e.amount_paise ?? 0}
          payee={e.paid_by === "self" ? e.submitted_by_name : e.vendor_name || "the vendor"}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            refresh();
          }}
        />
      )}
    </div>
  );
}

function Item({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="font-ui text-[11px] font-bold uppercase tracking-[0.1em] text-ignite-muted">{label}</dt>
      <dd className="m-0 font-ui text-[15px] text-ignite-ink">{children}</dd>
    </div>
  );
}

function AddBillDialog({
  expense,
  isFinance,
  advances,
  onClose,
  onDone,
}: {
  expense: ExpenseDetail["expense"];
  isFinance: boolean;
  advances: ExpenseDetail["advances"];
  onClose: () => void;
  onDone: () => void;
}) {
  const [amount, setAmount] = useState<number | null>(expense.estimate_paise);
  const [gst, setGst] = useState<number | null>(null);
  const [billNo, setBillNo] = useState("");
  const [billDate, setBillDate] = useState(todayIst());
  const [vendor, setVendor] = useState(expense.vendor_name ?? "");
  const [paidBy, setPaidBy] = useState<PaidBy>(isFinance ? "org" : "self");
  const [advanceId, setAdvanceId] = useState(advances[0]?.id ?? "");
  const [busy, setBusy] = useState(false);

  async function save() {
    if (!amount) return toast.error("Enter the bill total.");
    setBusy(true);
    const res = await submitBill(expense.id, {
      amount_paise: amount,
      gst_paise: gst,
      bill_no: billNo,
      bill_date: billDate,
      vendor_name: vendor,
      paid_by: paidBy,
      advance_id: paidBy === "advance" ? advanceId : null,
    });
    setBusy(false);
    if (!res.success) return toast.error(res.error);
    toast.success("Bill details saved. Now attach the bill photo or PDF below.");
    onDone();
  }

  return (
    <Modal title="Add the bill" onClose={onClose} busy={busy}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Bill total (with GST)">
          <MoneyInput value={amount} onChange={setAmount} required ariaLabel="Bill total" />
        </Field>
        <Field
          label="GST (optional)"
          trailing={
            amount ? (
              <div className="flex gap-1.5">
                {[5, 12, 18].map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setGst(gstFromInclusive(amount, r))}
                    className="rounded-full border border-ignite-edge/[0.14] px-2 py-0.5 font-ui text-[12px] font-semibold text-ignite-ink-soft"
                  >
                    {r}%
                  </button>
                ))}
              </div>
            ) : null
          }
        >
          <MoneyInput value={gst} onChange={setGst} ariaLabel="GST" />
        </Field>
        <Field label="Bill number">
          <TextInput value={billNo} maxLength={60} onChange={(ev) => setBillNo(ev.target.value)} />
        </Field>
        <Field label="Bill date">
          <TextInput type="date" value={billDate} max={todayIst()} onChange={(ev) => setBillDate(ev.target.value)} />
        </Field>
      </div>
      <Field label="Vendor / shop">
        <TextInput value={vendor} maxLength={120} onChange={(ev) => setVendor(ev.target.value)} />
      </Field>
      {expense.estimate_paise && amount && amount > expense.estimate_paise * 1.1 && (
        <p className="m-0 font-ui text-[13px] font-semibold text-ignite-warn">
          That&apos;s {formatINR(amount - expense.estimate_paise)} more than the approved estimate. Finance will check it.
        </p>
      )}
      <Field label="Who pays?">
        <Select value={paidBy} onChange={(ev) => setPaidBy(ev.target.value as PaidBy)}>
          <option value="org">{PAID_BY_LABELS.org}</option>
          <option value="self">{isFinance ? "The submitter paid (reimburse them)" : PAID_BY_LABELS.self}</option>
          {advances.length > 0 && <option value="advance">{PAID_BY_LABELS.advance}</option>}
        </Select>
      </Field>
      {paidBy === "advance" && (
        <Select value={advanceId} onChange={(ev) => setAdvanceId(ev.target.value)} aria-label="Cash advance">
          {advances.map((a) => (
            <option key={a.id} value={a.id}>
              ADV-{String(a.ref_no).padStart(3, "0")} · {a.purpose} · {formatINR(a.balance_paise)} left
            </option>
          ))}
        </Select>
      )}
      <PrimaryButton onClick={save} loading={busy} disabled={busy}>
        Save bill details
      </PrimaryButton>
    </Modal>
  );
}

export function MarkPaidDialog({
  ids,
  totalPaise,
  payee,
  onClose,
  onDone,
}: {
  ids: string[];
  totalPaise: number;
  payee: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [mode, setMode] = useState<string>("upi");
  const [reference, setReference] = useState("");
  const [paidOn, setPaidOn] = useState(todayIst());
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    const res = await markPaid({ ids, mode, reference, paidOn });
    setBusy(false);
    if (!res.success) return toast.error(res.error);
    toast.success(res.count === 1 ? "Marked paid." : `${res.count} bills marked paid.`);
    onDone();
  }

  return (
    <Modal title={`Pay ${formatINR(totalPaise)} to ${payee}`} onClose={onClose} busy={busy}>
      <p className="m-0 font-ui text-[14px] text-ignite-muted">
        {ids.length === 1 ? "Record the payment you made." : `One payment covering ${ids.length} bills.`} Attach the payment screenshot on the bill afterwards if you have one.
      </p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Paid by">
          <Select value={mode} onChange={(ev) => setMode(ev.target.value)}>
            {PAYMENT_MODES.map((m) => (
              <option key={m} value={m}>
                {PAYMENT_MODE_LABELS[m]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Paid on">
          <TextInput type="date" value={paidOn} max={todayIst()} onChange={(ev) => setPaidOn(ev.target.value)} />
        </Field>
      </div>
      <Field label={mode === "cash" ? "Reference (optional)" : "UTR / reference number"}>
        <TextInput value={reference} maxLength={100} onChange={(ev) => setReference(ev.target.value)} placeholder={mode === "upi" ? "12-digit UPI reference" : ""} />
      </Field>
      <PrimaryButton onClick={save} loading={busy} disabled={busy || (mode !== "cash" && !reference.trim())}>
        Mark paid
      </PrimaryButton>
    </Modal>
  );
}
