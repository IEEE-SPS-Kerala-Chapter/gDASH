"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CheckCircle2, Circle, Plus } from "lucide-react";
import {
  adjustAdvance,
  cancelAdvance,
  closeAdvance,
  decideAdvance,
  decideEntry,
  notifyEntriesSubmitted,
  recordDisbursement,
  recordRefund,
  reverseEntry,
  reverseRefund,
  saveEntry,
  setDisbursementStatus,
  setPaymentStatus,
  submitAdvance,
  type AdvanceDetail,
  type Entry,
} from "@/app/actions/finance-advances";
import type { LineOption } from "@/app/actions/finance";
import { Field, Select, TextArea, TextInput } from "@/components/admin/ui";
import { FileList, FilePicker, FileUploader, uploadFinanceFile } from "@/components/finance/files";
import { HistoryList, NoteModal } from "@/components/finance/common";
import { InstructionPanel } from "@/components/finance/instruction-panel";
import { BudgetCheck } from "@/components/finance/budget-request";
import { LineSelect } from "@/components/finance/pickers";
import { Facts, Modal, Money, MoneyInput, Notice, Section, SmallButton, Stat, StatusBadge, When } from "@/components/finance/ui";
import {
  DISBURSEMENT_MODES,
  PAYMENT_METHOD_LABELS,
  advanceRef,
  disbursementRef,
  entryRef,
  formatINR,
  maskAccount,
  refundRef,
  todayIst,
} from "@/lib/finance";

type Dialog =
  | { kind: "approve" }
  | { kind: "decide"; decision: "reject" | "return" }
  | { kind: "cancel" }
  | { kind: "disburse" }
  | { kind: "disb_status"; id: string; status: "failed" | "cancelled" }
  | { kind: "pay_status"; status: "processing" | "on_hold" | "failed" }
  | { kind: "entry"; entry: Entry | null }
  | { kind: "verify"; entry: Entry }
  | { kind: "entry_decide"; entry: Entry; decision: "reject" | "return" }
  | { kind: "entry_reverse"; entry: Entry }
  | { kind: "refund" }
  | { kind: "refund_reverse"; id: string }
  | { kind: "adjust" }
  | { kind: "close" };

export function AdvanceDetailView({ data, lines }: { data: AdvanceDetail; lines: LineOption[] }) {
  const router = useRouter();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [busy, setBusy] = useState(false);
  const a = data.advance;
  const t = a.totals;
  const owner = data.access.owner_ok;
  const mine = data.isMine && data.access.requester;
  const approved = a.approval_status === "approved";
  const closed = a.lifecycle_status === "closed";
  const refresh = () => router.refresh();
  const close = () => setDialog(null);

  async function run<T extends { success: boolean }>(p: Promise<T>, ok: string): Promise<boolean> {
    setBusy(true);
    const res = await p;
    setBusy(false);
    if (!res.success) {
      toast.error((res as unknown as { error: string }).error);
      return false;
    }
    toast.success(ok);
    refresh();
    return true;
  }

  const canEdit = mine && ["draft", "returned"].includes(a.approval_status);
  const canCancel = (mine && ["draft", "submitted", "under_review", "returned"].includes(a.approval_status)) || (owner && approved && t.disbursed_paise === 0 && !closed);
  const ownerDecides = owner && ["submitted", "under_review"].includes(a.approval_status);
  const canAddEntries = mine && approved && !closed && t.disbursed_paise > 0;
  const ready = {
    disbursed: t.disbursed_paise > 0,
    entries: t.open_entries === 0,
    balanced: t.outstanding_paise === 0,
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Link href="/dashboard/finance/advances" className="font-ui text-[13px] text-ignite-muted hover:text-ignite-ink">
          ← Cash advances
        </Link>
      </div>
      <Section
        title={`${advanceRef(a.ref_no)} · Cash advance`}
        actions={
          <>
            {canEdit && (
              <Link href={`/dashboard/finance/advances/${a.id}/edit`} className="inline-flex items-center rounded-full border border-ignite-edge/[0.16] px-4 py-2 font-ui text-[13px] font-bold text-ignite-ink hover:bg-ignite-lavender">
                Edit
              </Link>
            )}
            {canEdit && (
              <SmallButton tone="primary" busy={busy} onClick={() => run(submitAdvance(a.id), "Submitted to the Budget Owner.")}>
                Submit for approval
              </SmallButton>
            )}
            {canCancel && (
              <SmallButton tone="danger" onClick={() => setDialog({ kind: "cancel" })}>
                Cancel request
              </SmallButton>
            )}
          </>
        }
      >
        <div className="flex flex-wrap gap-2">
          <StatusBadge set="approval" status={a.approval_status} />
          {approved && <StatusBadge set="payment" status={a.payment_status} />}
          {approved && <StatusBadge set="lifecycle" status={a.lifecycle_status} />}
        </div>
        {a.approval_status === "returned" && a.decision_note ? (
          <Notice tone="danger">
            <b>Returned for correction:</b> {String(a.decision_note)}
          </Notice>
        ) : null}
        {a.approval_status === "rejected" && a.decision_note ? (
          <Notice tone="danger">
            <b>Rejected:</b> {String(a.decision_note)}
          </Notice>
        ) : null}
        <p className="m-0 font-ui text-[15px] text-ignite-ink">{a.purpose}</p>
        {mine && !approved && !["rejected", "cancelled"].includes(a.approval_status) && (
          <Notice>Once this advance is approved and paid to you, a “Bills spent against this advance” section appears below: add each bill there with its receipt.</Notice>
        )}
        <Facts
          items={[
            ["Requester", a.requester_name],
            ["Beneficiary", `${a.beneficiary_name}${a.beneficiary_role ? ` (${String(a.beneficiary_role)})` : ""}`],
            ["Authorisation", a.beneficiary_authorisation ? String(a.beneficiary_authorisation) : null],
            ["Budget", `${a.category_name} · ${a.line_label}`],
            ["Requested", formatINR(a.requested_paise)],
            ["Approved", a.approved_paise !== null ? formatINR(a.approved_paise) : null],
            ["Conditions", a.approval_conditions ? String(a.approval_conditions) : null],
            [
              "Pay by",
              `${PAYMENT_METHOD_LABELS[String(a.payment_method)] ?? a.payment_method}${
                a.pay_account_number ? ` · ${String(a.pay_account_holder)} · ${maskAccount(String(a.pay_account_number))} · ${String(a.pay_ifsc)}` : ""
              }${a.pay_upi_id ? ` · ${String(a.pay_upi_id)}` : ""}${a.pay_other ? ` · ${String(a.pay_other)}` : ""}`,
            ],
            ["Expected spending", a.expected_expense_date ? <When value={String(a.expected_expense_date)} /> : null],
            ["Expected settlement", a.expected_settlement_date ? <When value={String(a.expected_settlement_date)} /> : null],
            ["Submitted", a.submitted_at ? <When value={a.submitted_at} time /> : null],
            ["Decided", a.decided_at ? <>{String(a.decided_by_name ?? "—")}, <When value={String(a.decided_at)} time /></> : null],
            ["Remarks", a.remarks ? String(a.remarks) : null],
          ]}
        />
      </Section>

      {approved && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
          <Stat label="Approved" value={formatINR(t.approved_paise)} />
          <Stat label="Disbursed" value={formatINR(t.disbursed_paise)} hint={t.undisbursed_paise ? `${formatINR(t.undisbursed_paise)} still to pay` : undefined} />
          <Stat label="Bills verified" value={formatINR(t.verified_paise)} tone="success" />
          <Stat label="Bills pending" value={formatINR(t.pending_paise)} tone={t.pending_paise ? "warn" : undefined} />
          <Stat label="Refunded" value={formatINR(t.refunds_paise)} />
          <Stat
            label={t.outstanding_paise < 0 ? "Spent over advance" : "Outstanding"}
            value={formatINR(Math.abs(t.outstanding_paise))}
            tone={t.outstanding_paise === 0 ? "success" : t.outstanding_paise < 0 ? "danger" : "warn"}
          />
        </div>
      )}

      {owner && ["submitted", "under_review", "approved"].includes(a.approval_status) && (data.exposure.count > 0 || data.available_paise !== null) && (
        <Notice tone={data.exposure.outstanding_paise > 0 ? "warn" : "neutral"}>
          {data.available_paise !== null && approved && (
            <>
              Available in this subcategory now: <b>{formatINR(data.available_paise)}</b>.{" "}
            </>
          )}
          {data.exposure.count > 0 ? (
            <>
              {a.requester_name} has {data.exposure.count} other open advance{data.exposure.count === 1 ? "" : "s"}: approved {formatINR(data.exposure.approved_paise)}, disbursed{" "}
              {formatINR(data.exposure.disbursed_paise)}, verified {formatINR(data.exposure.verified_paise)}, refunded {formatINR(data.exposure.refunds_paise)},{" "}
              <b>outstanding {formatINR(data.exposure.outstanding_paise)}</b>.
            </>
          ) : (
            `${a.requester_name} has no other open advances.`
          )}
        </Notice>
      )}

      {(owner || data.access.super_admin) && ["submitted", "under_review"].includes(a.approval_status) && (
        <BudgetCheck
          target="advance"
          id={a.id}
          amountPaise={a.requested_paise}
          amountLabel="This advance asks for"
          lineText={`${a.category_name} · ${a.line_label}`}
          lineBudgetPaise={data.line_budget_paise}
          availablePaise={data.available_paise}
          requests={data.budgetRequests}
          canAsk={owner}
          isSuperAdmin={data.access.super_admin}
          title={`${advanceRef(a.ref_no)} ${a.purpose}`}
        />
      )}

      {ownerDecides && (
        <Section title="Your decision">
          <div className="flex flex-wrap gap-2">
            {a.approval_status === "submitted" && (
              <SmallButton busy={busy} onClick={() => run(decideAdvance(a.id, "review", {}), "Marked under review.")}>
                Start review
              </SmallButton>
            )}
            <SmallButton tone="success" onClick={() => setDialog({ kind: "approve" })}>
              Approve
            </SmallButton>
            <SmallButton onClick={() => setDialog({ kind: "decide", decision: "return" })}>Return for correction</SmallButton>
            <SmallButton tone="danger" onClick={() => setDialog({ kind: "decide", decision: "reject" })}>
              Reject
            </SmallButton>
          </div>
        </Section>
      )}

      <Section title="Supporting documents">
        <FileList files={data.files} canRemove={(f) => f.uploaded_by === data.callerId} onChanged={refresh} />
        {((mine && ["draft", "returned", "submitted"].includes(a.approval_status)) || (owner && !closed && !["rejected", "cancelled"].includes(a.approval_status))) && (
          <FileUploader to={{ target: "advance", targetId: a.id }} kinds={["supporting", "other"]} defaultKind="supporting" onUploaded={refresh} compact />
        )}
      </Section>

      {owner && approved && (
        <InstructionPanel
          target="advance"
          id={a.id}
          instructions={data.instructions}
          financeEmail={data.financeEmail}
          canGenerate={!closed && t.undisbursed_paise > 0}
          blockedReason={t.undisbursed_paise === 0 ? "The approved amount has been disbursed in full." : undefined}
        />
      )}

      {approved && (
        <Section
          title="Disbursements"
          actions={
            owner &&
            !closed && (
              <>
                {t.undisbursed_paise > 0 && (
                  <SmallButton tone="primary" onClick={() => setDialog({ kind: "disburse" })}>
                    <Plus className="h-3.5 w-3.5" /> Record disbursement
                  </SmallButton>
                )}
                {!["disbursed", "cancelled"].includes(a.payment_status) && (
                  <Select aria-label="Set payment status" value="" onChange={(e) => e.target.value && setDialog({ kind: "pay_status", status: e.target.value as "processing" | "on_hold" | "failed" })} className="w-auto py-2 text-[13px]">
                    <option value="">Payment status…</option>
                    <option value="processing">Processing</option>
                    <option value="on_hold">On hold</option>
                    <option value="failed">Failed</option>
                  </Select>
                )}
              </>
            )
          }
        >
          {data.disbursements.length === 0 ? (
            <p className="m-0 font-ui text-[14px] text-ignite-muted">Nothing paid yet.</p>
          ) : (
            <div className="flex flex-col gap-3">
              {data.disbursements.map((d) => (
                <div key={d.id} className="flex flex-col gap-2 rounded-xl border border-ignite-edge/[0.08] p-3">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-ui text-[14px]">
                    <b>{disbursementRef(d.ref_no)}</b>
                    <Money paise={d.amount_paise} className="font-semibold" />
                    <span className="text-ignite-muted">
                      <When value={d.paid_on} /> · {PAYMENT_METHOD_LABELS[d.mode] ?? d.mode} · UTR {d.utr}
                      {d.finance_ref ? ` · ${d.finance_ref}` : ""}
                    </span>
                    <span className={d.status === "confirmed" ? "text-ignite-success" : "text-ignite-danger"}>{d.status}</span>
                    {owner && d.status === "confirmed" && !closed && (
                      <span className="ml-auto flex gap-2">
                        <SmallButton tone="danger" onClick={() => setDialog({ kind: "disb_status", id: d.id, status: "failed" })}>
                          Mark failed
                        </SmallButton>
                      </span>
                    )}
                  </div>
                  {d.status_note && <span className="font-ui text-[12px] text-ignite-muted">{d.status_note}</span>}
                  <FileList files={d.files} canRemove={() => false} onChanged={refresh} />
                  {owner && <FileUploader to={{ target: "disbursement", targetId: d.id }} kinds={["payment_proof"]} defaultKind="payment_proof" onUploaded={refresh} compact />}
                </div>
              ))}
            </div>
          )}
        </Section>
      )}

      {approved && (
        <Section
          title="Bills spent against this advance"
          actions={
            canAddEntries && (
              <SmallButton tone="primary" onClick={() => setDialog({ kind: "entry", entry: null })}>
                <Plus className="h-3.5 w-3.5" /> Add a bill
              </SmallButton>
            )
          }
        >
          {mine && approved && t.disbursed_paise === 0 && <Notice>You can add bills once the advance has been paid to you.</Notice>}
          {data.entries.length === 0 ? (
            <p className="m-0 font-ui text-[14px] text-ignite-muted">No bills submitted yet.</p>
          ) : (
            <div className="flex flex-col gap-3">
              {data.entries.map((e) => (
                <EntryCard
                  key={e.id}
                  e={e}
                  owner={owner && !closed}
                  mine={mine && !closed}
                  callerId={data.callerId}
                  busy={busy}
                  onAction={(d) => setDialog(d)}
                  onReview={() => run(decideEntry(e.id, "review", {}), "Marked under review.")}
                  refresh={refresh}
                />
              ))}
            </div>
          )}
        </Section>
      )}

      {approved && (t.refunds_paise > 0 || data.refunds.length > 0 || (owner && !closed)) && (
        <Section
          title="Refunds and adjustments"
          actions={
            owner &&
            !closed && (
              <>
                <SmallButton onClick={() => setDialog({ kind: "refund" })}>Record refund</SmallButton>
                <SmallButton onClick={() => setDialog({ kind: "adjust" })}>Authorised adjustment</SmallButton>
              </>
            )
          }
        >
          {data.refunds.length === 0 && data.adjustments.length === 0 ? (
            <p className="m-0 font-ui text-[14px] text-ignite-muted">
              {t.outstanding_paise > 0 && t.open_entries === 0
                ? `${formatINR(t.outstanding_paise)} unspent: ${mine ? "return it to Gadgeon and send the Budget Owner the transfer reference." : "the requester should return it."}`
                : "None."}
            </p>
          ) : (
            <div className="flex flex-col gap-3">
              {data.refunds.map((r) => (
                <div key={r.id} className="flex flex-col gap-2 rounded-xl border border-ignite-edge/[0.08] p-3">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-ui text-[14px]">
                    <b>{refundRef(r.ref_no)}</b>
                    <Money paise={r.amount_paise} className={r.status === "reversed" ? "line-through" : "font-semibold"} />
                    <span className="text-ignite-muted">
                      <When value={r.received_on} /> · {PAYMENT_METHOD_LABELS[r.mode] ?? r.mode} · {r.reference}
                    </span>
                    {r.status === "reversed" && <span className="text-ignite-danger">reversed: {r.reversal_reason}</span>}
                    {owner && r.status === "confirmed" && !closed && (
                      <span className="ml-auto">
                        <SmallButton tone="danger" onClick={() => setDialog({ kind: "refund_reverse", id: r.id })}>
                          Reverse
                        </SmallButton>
                      </span>
                    )}
                  </div>
                  <FileList files={r.files} canRemove={() => false} onChanged={refresh} />
                  {owner && r.status === "confirmed" && <FileUploader to={{ target: "refund", targetId: r.id }} kinds={["refund_proof"]} defaultKind="refund_proof" onUploaded={refresh} compact />}
                </div>
              ))}
              {data.adjustments.map((j) => (
                <div key={j.id} className="flex flex-wrap items-center gap-x-3 rounded-xl border border-ignite-edge/[0.08] p-3 font-ui text-[14px]">
                  <b>Adjustment</b>
                  <Money paise={j.amount_paise} className="font-semibold" />
                  <span className="text-ignite-muted">
                    {j.amount_paise > 0 ? "written off as spent" : "extra spending accepted"} · {j.reason}
                    {j.approval_ref ? ` · ${j.approval_ref}` : ""} · {j.created_by_name} · <When value={j.created_at} />
                  </span>
                </div>
              ))}
            </div>
          )}
        </Section>
      )}

      {owner && approved && !closed && (
        <Section title="Close the advance">
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0 font-ui text-[14px]">
            {(
              [
                [ready.disbursed, "Money disbursed"],
                [ready.entries, "Every bill verified, rejected or reversed"],
                [ready.balanced, t.outstanding_paise > 0 ? `Balanced (${formatINR(t.outstanding_paise)} still outstanding: refund or adjust)` : t.outstanding_paise < 0 ? `Balanced (${formatINR(-t.outstanding_paise)} spent over the advance: record an adjustment)` : "Balanced"],
              ] as [boolean, string][]
            ).map(([ok, label]) => (
              <li key={label} className="flex items-center gap-2">
                {ok ? <CheckCircle2 className="h-4 w-4 text-ignite-success" /> : <Circle className="h-4 w-4 text-ignite-muted" />}
                {label}
              </li>
            ))}
          </ul>
          <div>
            <SmallButton tone="primary" disabled={!(ready.disbursed && ready.entries && ready.balanced)} onClick={() => setDialog({ kind: "close" })}>
              Close advance
            </SmallButton>
          </div>
        </Section>
      )}
      {closed && (
        <Notice tone="success">
          Closed on <When value={String(a.closed_at)} time /> by {String(a.closed_by_name ?? "—")}
          {a.closure_remarks ? `: ${String(a.closure_remarks)}` : "."}
        </Notice>
      )}

      <Section title="History">
        <HistoryList
          rows={data.history}
          refOf={(r) => {
            if (r.target_type !== "entry") return null;
            const e = data.entries.find((x) => x.id === r.target_id);
            return e ? entryRef(e.ref_no) : null;
          }}
        />
      </Section>

      {/* ------------------------------ dialogs ------------------------------ */}
      {dialog?.kind === "approve" && <ApproveModal requested={a.requested_paise} available={data.available_paise} onClose={close} onSubmit={(amt, cond, note) => run(decideAdvance(a.id, "approve", { amountPaise: amt, conditions: cond, note }), "Approved. Generate the payment email next.")} />}
      {dialog?.kind === "decide" && (
        <NoteModal
          title={dialog.decision === "reject" ? "Reject this advance" : "Return for correction"}
          label={dialog.decision === "reject" ? "Reason" : "What needs correcting"}
          confirmLabel={dialog.decision === "reject" ? "Reject" : "Return"}
          tone={dialog.decision === "reject" ? "danger" : "primary"}
          onClose={close}
          onSubmit={(note) => run(decideAdvance(a.id, dialog.decision, { note }), dialog.decision === "reject" ? "Rejected." : "Returned to the requester.")}
        />
      )}
      {dialog?.kind === "cancel" && (
        <NoteModal title="Cancel this request" label="Reason" confirmLabel="Cancel request" tone="danger" onClose={close} onSubmit={(note) => run(cancelAdvance(a.id, note), "Cancelled.")} />
      )}
      {dialog?.kind === "disburse" && (
        <PaymentModal
          title="Record a disbursement"
          max={t.undisbursed_paise}
          modes={DISBURSEMENT_MODES}
          withStatus
          onClose={close}
          onSubmit={async (v, file) => {
            setBusy(true);
            const res = await recordDisbursement(a.id, v);
            if (res.success && file) await uploadFinanceFile(file, "payment_proof", { target: "disbursement", targetId: res.id });
            setBusy(false);
            if (!res.success) {
              toast.error(res.error);
              return false;
            }
            toast.success(v.status === "failed" ? "Failed payment recorded." : "Disbursement recorded.");
            refresh();
            return true;
          }}
        />
      )}
      {dialog?.kind === "disb_status" && (
        <NoteModal title="Mark this disbursement as failed" label="What happened" confirmLabel="Mark failed" tone="danger" onClose={close} onSubmit={(note) => run(setDisbursementStatus(dialog.id, dialog.status, note), "Updated.")} />
      )}
      {dialog?.kind === "pay_status" && (
        <NoteModal
          title={`Set payment status: ${dialog.status.replace("_", " ")}`}
          required={dialog.status !== "processing"}
          confirmLabel="Save"
          onClose={close}
          onSubmit={(note) => run(setPaymentStatus("advance", a.id, dialog.status, note), "Payment status updated.")}
        />
      )}
      {dialog?.kind === "entry" && (
        <EntryModal
          advanceId={a.id}
          entry={dialog.entry}
          lines={lines}
          defaultLineId={a.line_id}
          onClose={close}
          onDone={() => {
            close();
            refresh();
          }}
        />
      )}
      {dialog?.kind === "verify" && (
        <VerifyModal
          entry={dialog.entry}
          onClose={close}
          onSubmit={(amt, cross, ref, note) =>
            run(decideEntry(dialog.entry.id, "verify", { amountPaise: amt, crossCategory: cross, adjustmentRef: ref, note }), "Verified.").then((ok) => ok)
          }
        />
      )}
      {dialog?.kind === "entry_decide" && (
        <NoteModal
          title={`${dialog.decision === "reject" ? "Reject" : "Return"} ${entryRef(dialog.entry.ref_no)}`}
          label={dialog.decision === "reject" ? "Reason" : "What to clarify"}
          confirmLabel={dialog.decision === "reject" ? "Reject" : "Return"}
          tone={dialog.decision === "reject" ? "danger" : "primary"}
          onClose={close}
          onSubmit={(note) => run(decideEntry(dialog.entry.id, dialog.decision, { note }), "Done.")}
        />
      )}
      {dialog?.kind === "entry_reverse" && (
        <NoteModal
          title={`Reverse verification of ${entryRef(dialog.entry.ref_no)}`}
          label="Reason"
          confirmLabel="Reverse"
          tone="danger"
          onClose={close}
          onSubmit={(note) => run(reverseEntry(dialog.entry.id, note), "Verification reversed.")}
        />
      )}
      {dialog?.kind === "refund" && (
        <RefundModal
          max={Math.max(t.outstanding_paise, 0)}
          onClose={close}
          onSubmit={async (v, file) => {
            setBusy(true);
            const res = await recordRefund(a.id, v);
            if (res.success && file) await uploadFinanceFile(file, "refund_proof", { target: "refund", targetId: res.id });
            setBusy(false);
            if (!res.success) {
              toast.error(res.error);
              return false;
            }
            toast.success(res.provisional ? "Refund recorded. Some bills are still pending, so the balance may change." : "Refund recorded.");
            refresh();
            return true;
          }}
        />
      )}
      {dialog?.kind === "refund_reverse" && (
        <NoteModal title="Reverse this refund" label="Reason" confirmLabel="Reverse" tone="danger" onClose={close} onSubmit={(note) => run(reverseRefund(dialog.id, note), "Refund reversed.")} />
      )}
      {dialog?.kind === "adjust" && <AdjustModal outstanding={t.outstanding_paise} onClose={close} onSubmit={(amt, reason, ref) => run(adjustAdvance(a.id, amt, reason, ref), "Adjustment recorded.")} />}
      {dialog?.kind === "close" && (
        <NoteModal title="Close this advance" label="Closure remarks" required={false} confirmLabel="Close advance" onClose={close} onSubmit={(note) => run(closeAdvance(a.id, note), "Advance closed.")} />
      )}
    </div>
  );
}

function EntryCard({
  e,
  owner,
  mine,
  callerId,
  busy,
  onAction,
  onReview,
  refresh,
}: {
  e: Entry;
  owner: boolean;
  mine: boolean;
  callerId: string;
  busy: boolean;
  onAction: (d: Dialog) => void;
  onReview: () => void;
  refresh: () => void;
}) {
  const open = ["submitted", "under_review"].includes(e.status);
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-ignite-edge/[0.08] p-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-ui text-[14px]">
        <b>{entryRef(e.ref_no)}</b>
        <span className="text-ignite-ink">{e.supplier}</span>
        <Money paise={e.total_paise} className="font-semibold" />
        <StatusBadge set="entry" status={e.status} />
        {e.reversed_at && <span className="font-semibold text-ignite-danger">verification reversed</span>}
        {e.possible_duplicate && <span className="font-semibold text-ignite-danger">possible duplicate</span>}
        {e.cross_category && <span className="font-semibold text-ignite-warn">different category</span>}
      </div>
      <span className="font-ui text-[13px] text-ignite-muted">
        <When value={e.expense_date} /> · {e.description}
        {e.invoice_no ? ` · invoice ${e.invoice_no}` : ""} · {e.category_name} · {e.line_label}
        {e.gst_paise ? ` · GST ${formatINR(e.gst_paise)}` : ""}
        {e.payment_ref ? ` · paid via ${e.payment_ref}` : ""}
      </span>
      {e.status === "verified" && e.verified_paise !== null && e.verified_paise !== e.total_paise && (
        <span className="font-ui text-[13px] text-ignite-warn">Verified {formatINR(e.verified_paise)} of {formatINR(e.total_paise)}</span>
      )}
      {e.decision_note && (
        <span className="font-ui text-[13px] italic text-ignite-ink-soft">
          “{e.decision_note}” {e.decided_by_name ? `— ${e.decided_by_name}` : ""}
        </span>
      )}
      {e.reversal_reason && <span className="font-ui text-[13px] italic text-ignite-danger">Reversed: “{e.reversal_reason}”</span>}
      <FileList files={e.files} canRemove={(f) => f.uploaded_by === callerId && e.status === "returned"} onChanged={refresh} />
      {((mine && ["submitted", "returned"].includes(e.status)) || (owner && open)) && (
        <FileUploader to={{ target: "entry", targetId: e.id }} kinds={["receipt", "invoice", "payment_proof", "supporting"]} defaultKind="receipt" onUploaded={refresh} compact />
      )}
      <div className="flex flex-wrap gap-2">
        {mine && e.status === "returned" && <SmallButton onClick={() => onAction({ kind: "entry", entry: e })}>Correct and resubmit</SmallButton>}
        {owner && e.status === "submitted" && (
          <SmallButton busy={busy} onClick={onReview}>
            Start review
          </SmallButton>
        )}
        {owner && open && (
          <>
            <SmallButton tone="success" onClick={() => onAction({ kind: "verify", entry: e })}>
              Verify
            </SmallButton>
            <SmallButton onClick={() => onAction({ kind: "entry_decide", entry: e, decision: "return" })}>Return</SmallButton>
            <SmallButton tone="danger" onClick={() => onAction({ kind: "entry_decide", entry: e, decision: "reject" })}>
              Reject
            </SmallButton>
          </>
        )}
        {owner && e.status === "verified" && !e.reversed_at && (
          <SmallButton tone="danger" onClick={() => onAction({ kind: "entry_reverse", entry: e })}>
            Reverse verification
          </SmallButton>
        )}
      </div>
    </div>
  );
}

function ApproveModal({
  requested,
  available,
  onClose,
  onSubmit,
}: {
  requested: number;
  available: number | null;
  onClose: () => void;
  onSubmit: (amt: number, cond: string, note: string) => Promise<boolean>;
}) {
  const cap = available === null ? requested : Math.min(requested, Math.max(available, 0));
  const [amt, setAmt] = useState<number | null>(cap || null);
  const [cond, setCond] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Modal title="Approve this advance" onClose={onClose} busy={busy}>
      <Field label="Approved amount" hint={`Up to the requested ${formatINR(requested)}. The amount is committed against the budget now.`}>
        <MoneyInput value={amt} onChange={setAmt} />
      </Field>
      {available !== null && requested > available && (
        <Notice tone="danger">
          Only {formatINR(Math.max(available, 0))} is available in this subcategory, so that&apos;s the most you can approve now. To approve the full {formatINR(requested)}, ask the Super Admin
          for the extra {formatINR(requested - Math.max(available, 0))} first.
        </Notice>
      )}
      <Field label="Conditions (optional)" hint="Shown to the requester and in the payment email.">
        <TextInput value={cond} onChange={(e) => setCond(e.target.value)} maxLength={500} />
      </Field>
      <Field label="Note (optional)">
        <TextArea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={1000} />
      </Field>
      <div className="flex justify-end gap-2">
        <SmallButton onClick={onClose} disabled={busy}>
          Cancel
        </SmallButton>
        <SmallButton
          tone="success"
          busy={busy}
          disabled={!amt || amt > requested || (available !== null && amt > available)}
          onClick={async () => {
            setBusy(true);
            const ok = await onSubmit(amt!, cond, note);
            setBusy(false);
            if (ok) onClose();
          }}
        >
          Approve {amt ? formatINR(amt) : ""}
        </SmallButton>
      </div>
    </Modal>
  );
}

type PayValues = { amountPaise: number; paidOn: string; mode: (typeof DISBURSEMENT_MODES)[number]; utr: string; financeRef: string; status: "confirmed" | "failed"; remarks: string };

export function PaymentModal({
  title,
  max,
  modes,
  withStatus = false,
  onClose,
  onSubmit,
}: {
  title: string;
  max: number;
  modes: readonly string[];
  withStatus?: boolean;
  onClose: () => void;
  onSubmit: (v: PayValues, file: File | null) => Promise<boolean>;
}) {
  const [v, setV] = useState({ amountPaise: max as number | null, paidOn: todayIst(), mode: "neft", utr: "", financeRef: "", status: "confirmed" as "confirmed" | "failed", remarks: "" });
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={title} onClose={onClose} busy={busy}>
      <Field label="Amount" hint={`Up to ${formatINR(max)}.`}>
        <MoneyInput value={v.amountPaise} onChange={(p) => setV({ ...v, amountPaise: p })} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Payment date">
          <TextInput type="date" value={v.paidOn} max={todayIst()} onChange={(e) => setV({ ...v, paidOn: e.target.value })} />
        </Field>
        <Field label="Mode">
          <Select value={v.mode} onChange={(e) => setV({ ...v, mode: e.target.value })}>
            {modes.map((m) => (
              <option key={m} value={m}>
                {PAYMENT_METHOD_LABELS[m] ?? m}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <Field label="UTR / transaction reference" hint="From Finance's confirmation.">
        <TextInput value={v.utr} onChange={(e) => setV({ ...v, utr: e.target.value })} maxLength={100} />
      </Field>
      <Field label="Finance's reference (optional)">
        <TextInput value={v.financeRef} onChange={(e) => setV({ ...v, financeRef: e.target.value })} maxLength={120} />
      </Field>
      {withStatus && (
        <Field label="Result">
          <Select value={v.status} onChange={(e) => setV({ ...v, status: e.target.value as "confirmed" | "failed" })}>
            <option value="confirmed">Paid (confirmed by Finance)</option>
            <option value="failed">Failed</option>
          </Select>
        </Field>
      )}
      <Field label="Remarks (optional)">
        <TextInput value={v.remarks} onChange={(e) => setV({ ...v, remarks: e.target.value })} maxLength={300} />
      </Field>
      <Field label="Proof of payment (optional now, can be added later)">
        <FilePicker files={file ? [file] : []} onChange={(fs) => setFile(fs[0] ?? null)} multiple={false} label="Attach proof" />
      </Field>
      <div className="flex justify-end gap-2">
        <SmallButton onClick={onClose} disabled={busy}>
          Cancel
        </SmallButton>
        <SmallButton
          tone="primary"
          busy={busy}
          disabled={!v.amountPaise || v.amountPaise > max || v.utr.trim().length < 3}
          onClick={async () => {
            setBusy(true);
            const ok = await onSubmit({ ...v, amountPaise: v.amountPaise!, mode: v.mode as PayValues["mode"] }, file);
            setBusy(false);
            if (ok) onClose();
          }}
        >
          Save
        </SmallButton>
      </div>
    </Modal>
  );
}

function RefundModal({
  max,
  onClose,
  onSubmit,
}: {
  max: number;
  onClose: () => void;
  onSubmit: (v: { amountPaise: number; receivedOn: string; mode: (typeof DISBURSEMENT_MODES)[number]; reference: string; receivingAccount: string }, file: File | null) => Promise<boolean>;
}) {
  const [v, setV] = useState({ amountPaise: (max || null) as number | null, receivedOn: todayIst(), mode: "neft", reference: "", receivingAccount: "" });
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Modal title="Record a refund" onClose={onClose} busy={busy}>
      <Field label="Amount returned" hint={max ? `Outstanding now: ${formatINR(max)}.` : undefined}>
        <MoneyInput value={v.amountPaise} onChange={(p) => setV({ ...v, amountPaise: p })} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Received on">
          <TextInput type="date" value={v.receivedOn} max={todayIst()} onChange={(e) => setV({ ...v, receivedOn: e.target.value })} />
        </Field>
        <Field label="Mode">
          <Select value={v.mode} onChange={(e) => setV({ ...v, mode: e.target.value })}>
            {DISBURSEMENT_MODES.map((m) => (
              <option key={m} value={m}>
                {PAYMENT_METHOD_LABELS[m] ?? m}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <Field label="UTR / reference">
        <TextInput value={v.reference} onChange={(e) => setV({ ...v, reference: e.target.value })} maxLength={100} />
      </Field>
      <Field label="Received into (optional)" hint="Which Gadgeon account, e.g. 'Gadgeon current ••1234'.">
        <TextInput value={v.receivingAccount} onChange={(e) => setV({ ...v, receivingAccount: e.target.value })} maxLength={120} />
      </Field>
      <Field label="Proof (optional now)">
        <FilePicker files={file ? [file] : []} onChange={(fs) => setFile(fs[0] ?? null)} multiple={false} label="Attach proof" />
      </Field>
      <div className="flex justify-end gap-2">
        <SmallButton onClick={onClose} disabled={busy}>
          Cancel
        </SmallButton>
        <SmallButton
          tone="primary"
          busy={busy}
          disabled={!v.amountPaise || v.reference.trim().length < 3}
          onClick={async () => {
            setBusy(true);
            const ok = await onSubmit({ ...v, amountPaise: v.amountPaise!, mode: v.mode as (typeof DISBURSEMENT_MODES)[number] }, file);
            setBusy(false);
            if (ok) onClose();
          }}
        >
          Save refund
        </SmallButton>
      </div>
    </Modal>
  );
}

function AdjustModal({ outstanding, onClose, onSubmit }: { outstanding: number; onClose: () => void; onSubmit: (amt: number, reason: string, ref: string) => Promise<boolean> }) {
  const [dir, setDir] = useState<"writeoff" | "excess">(outstanding < 0 ? "excess" : "writeoff");
  const [amt, setAmt] = useState<number | null>(Math.abs(outstanding) || null);
  const [reason, setReason] = useState("");
  const [ref, setRef] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Modal title="Authorised adjustment" onClose={onClose} busy={busy}>
      <Notice>
        Use only with written authority. <b>Write off</b> treats an unreturned balance as spent (it counts as actual expense). <b>Accept extra spending</b> settles bills verified above the money
        disbursed (nothing more is paid out here).
      </Notice>
      <Field label="Type">
        <Select value={dir} onChange={(e) => setDir(e.target.value as "writeoff" | "excess")}>
          <option value="writeoff">Write off an unreturned balance</option>
          <option value="excess">Accept spending above the disbursed amount</option>
        </Select>
      </Field>
      <Field label="Amount">
        <MoneyInput value={amt} onChange={setAmt} />
      </Field>
      <Field label="Reason">
        <TextArea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={500} />
      </Field>
      <Field label="Approval reference" hint="Who authorised it, and where (email, minutes).">
        <TextInput value={ref} onChange={(e) => setRef(e.target.value)} maxLength={120} />
      </Field>
      <div className="flex justify-end gap-2">
        <SmallButton onClick={onClose} disabled={busy}>
          Cancel
        </SmallButton>
        <SmallButton
          tone="primary"
          busy={busy}
          disabled={!amt || reason.trim().length < 5 || ref.trim().length < 2}
          onClick={async () => {
            setBusy(true);
            const ok = await onSubmit(dir === "writeoff" ? amt! : -amt!, reason, ref);
            setBusy(false);
            if (ok) onClose();
          }}
        >
          Record adjustment
        </SmallButton>
      </div>
    </Modal>
  );
}

function VerifyModal({
  entry,
  onClose,
  onSubmit,
}: {
  entry: Entry;
  onClose: () => void;
  onSubmit: (amt: number, cross: boolean, ref: string, note: string) => Promise<boolean>;
}) {
  const [amt, setAmt] = useState<number | null>(entry.total_paise);
  const [cross, setCross] = useState(false);
  const [ref, setRef] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const partial = amt !== null && amt < entry.total_paise;
  const hasReceipt = entry.files.some((f) => !f.removed_at && ["receipt", "invoice"].includes(f.kind));
  return (
    <Modal title={`Verify ${entryRef(entry.ref_no)}`} onClose={onClose} busy={busy}>
      {!hasReceipt && <Notice tone="danger">There is no receipt or invoice attached yet. Ask for one (Return) before verifying.</Notice>}
      {entry.possible_duplicate && <Notice tone="danger">This may duplicate another bill (same supplier, invoice number, amount or file). Check before verifying.</Notice>}
      <Field label="Verified amount" hint={`Bill total ${formatINR(entry.total_paise)}. Verify less only for the eligible part.`}>
        <MoneyInput value={amt} onChange={setAmt} />
      </Field>
      {partial && (
        <Field label="Why less? (required)">
          <TextArea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={1000} />
        </Field>
      )}
      {!partial && (
        <Field label="Note (optional)">
          <TextArea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={1000} />
        </Field>
      )}
      {entry.cross_category && (
        <>
          <Notice tone="warn">This bill is charged to a different category than the advance ({entry.category_name}).</Notice>
          <label className="flex items-center gap-2.5 font-ui text-[14px]">
            <input type="checkbox" checked={cross} onChange={(e) => setCross(e.target.checked)} className="h-4 w-4" />I authorise charging it to {entry.category_name}
          </label>
          <Field label="Authorisation reference (optional)">
            <TextInput value={ref} onChange={(e) => setRef(e.target.value)} maxLength={120} />
          </Field>
        </>
      )}
      <div className="flex justify-end gap-2">
        <SmallButton onClick={onClose} disabled={busy}>
          Cancel
        </SmallButton>
        <SmallButton
          tone="success"
          busy={busy}
          disabled={!amt || amt > entry.total_paise || !hasReceipt || (partial && note.trim().length < 3) || (entry.cross_category && !cross)}
          onClick={async () => {
            setBusy(true);
            const ok = await onSubmit(amt!, cross, ref, note);
            setBusy(false);
            if (ok) onClose();
          }}
        >
          Verify {amt ? formatINR(amt) : ""}
        </SmallButton>
      </div>
    </Modal>
  );
}

/** Submit (or correct) one bill spent from an advance, with its receipt. */
function EntryModal({
  advanceId,
  entry,
  lines,
  defaultLineId,
  onClose,
  onDone,
}: {
  advanceId: string;
  entry: Entry | null;
  lines: LineOption[];
  defaultLineId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [v, setV] = useState({
    lineId: entry?.line_id ?? defaultLineId,
    expenseDate: entry?.expense_date ?? todayIst(),
    supplier: entry?.supplier ?? "",
    description: entry?.description ?? "",
    invoiceNo: entry?.invoice_no ?? "",
    gstPaise: entry?.gst_paise ?? (0 as number | null),
    otherPaise: entry?.other_paise ?? (0 as number | null),
    totalPaise: entry?.total_paise ?? (null as number | null),
    paymentRef: entry?.payment_ref ?? "",
    remarks: entry?.remarks ?? "",
  });
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const needsFile = !entry || !entry.files.some((f) => !f.removed_at && ["receipt", "invoice"].includes(f.kind));

  async function submit() {
    if (!v.totalPaise) return toast.error("Enter the bill total.");
    if (needsFile && !files.length) return toast.error("Attach the receipt or invoice.");
    setBusy(true);
    const gst = v.gstPaise ?? 0;
    const other = v.otherPaise ?? 0;
    const res = await saveEntry(entry?.id ?? null, advanceId, {
      lineId: v.lineId,
      expenseDate: v.expenseDate,
      supplier: v.supplier,
      description: v.description,
      invoiceNo: v.invoiceNo,
      taxablePaise: gst || other ? v.totalPaise - gst - other : null,
      gstPaise: gst,
      otherPaise: other,
      totalPaise: v.totalPaise,
      paymentRef: v.paymentRef,
      remarks: v.remarks,
    });
    if (!res.success) {
      setBusy(false);
      return toast.error(res.error);
    }
    for (const f of files) await uploadFinanceFile(f, f.type === "application/pdf" ? "invoice" : "receipt", { target: "entry", targetId: res.id });
    if (!entry) await notifyEntriesSubmitted(advanceId, 1);
    setBusy(false);
    toast[res.duplicate ? "warning" : "success"](res.duplicate ? "Submitted, but it looks like a bill already submitted. The Budget Owner will check." : "Bill submitted for verification.");
    onDone();
  }

  return (
    <Modal title={entry ? `Correct ${entryRef(entry.ref_no)}` : "Add a bill"} onClose={onClose} busy={busy} wide>
      {entry?.decision_note && <Notice tone="danger">{entry.decision_note}</Notice>}
      <Field label="Budget subcategory" hint="Usually the advance's own; choose another only if the spend belongs there.">
        <LineSelect lines={lines} value={v.lineId} onChange={(x) => setV({ ...v, lineId: x })} />
      </Field>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Date of the bill">
          <TextInput type="date" value={v.expenseDate} max={todayIst()} onChange={(e) => setV({ ...v, expenseDate: e.target.value })} />
        </Field>
        <Field label="Supplier / shop">
          <TextInput value={v.supplier} onChange={(e) => setV({ ...v, supplier: e.target.value })} maxLength={160} />
        </Field>
      </div>
      <Field label="What was bought">
        <TextInput value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} maxLength={300} />
      </Field>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field label="Bill total">
          <MoneyInput value={v.totalPaise} onChange={(p) => setV({ ...v, totalPaise: p })} />
        </Field>
        <Field label="GST in it (optional)">
          <MoneyInput value={v.gstPaise} onChange={(p) => setV({ ...v, gstPaise: p })} />
        </Field>
        <Field label="Other charges (optional)">
          <MoneyInput value={v.otherPaise} onChange={(p) => setV({ ...v, otherPaise: p })} />
        </Field>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Invoice / bill number (optional)">
          <TextInput value={v.invoiceNo} onChange={(e) => setV({ ...v, invoiceNo: e.target.value })} maxLength={60} />
        </Field>
        <Field label="How you paid (optional)" hint="e.g. UPI ref, card, cash.">
          <TextInput value={v.paymentRef} onChange={(e) => setV({ ...v, paymentRef: e.target.value })} maxLength={120} />
        </Field>
      </div>
      <Field label="Remarks (optional)">
        <TextInput value={v.remarks} onChange={(e) => setV({ ...v, remarks: e.target.value })} maxLength={500} />
      </Field>
      <Field label={needsFile ? "Receipt or invoice (required)" : "Add another file (optional)"} hint="PDF or photo, up to 15 MB each.">
        <FilePicker files={files} onChange={setFiles} label="Attach receipt or invoice" />
      </Field>
      <div className="flex justify-end gap-2">
        <SmallButton onClick={onClose} disabled={busy}>
          Cancel
        </SmallButton>
        <SmallButton tone="primary" busy={busy} onClick={submit}>
          {entry ? "Resubmit" : "Submit bill"}
        </SmallButton>
      </div>
    </Modal>
  );
}
