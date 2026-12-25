"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { adjustBill, cancelBill, decideBill, recordBillPayment, reverseBillPayment, submitBill, type BillDetail } from "@/app/actions/finance-bills";
import { setPaymentStatus } from "@/app/actions/finance-advances";
import { Field, Select, TextArea, TextInput } from "@/components/admin/ui";
import { PaymentModal } from "@/components/finance/advance-detail";
import { HistoryList, NoteModal } from "@/components/finance/common";
import { FileList, FileUploader, uploadFinanceFile } from "@/components/finance/files";
import { InstructionPanel } from "@/components/finance/instruction-panel";
import { BudgetCheck, overBudget } from "@/components/finance/budget-request";
import { Facts, Modal, Money, MoneyInput, Notice, RowLink, Section, SmallButton, Stat, StatusBadge, When } from "@/components/finance/ui";
import { BILL_PAYMENT_MODES, PAYMENT_METHOD_LABELS, billRef, formatINR, paymentRef, vendorRef } from "@/lib/finance";

type Dialog =
  | { kind: "decide"; decision: "reject" | "return" | "approve" }
  | { kind: "cancel" }
  | { kind: "pay" }
  | { kind: "pay_reverse"; id: string }
  | { kind: "pay_status"; status: "processing" | "on_hold" | "failed" }
  | { kind: "writeoff" };

export function BillDetailView({ data }: { data: BillDetail }) {
  const router = useRouter();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [busy, setBusy] = useState(false);
  const b = data.bill;
  const owner = data.access.owner_ok;
  const mine = data.isMine && data.access.requester;
  const approved = b.approval_status === "approved";
  const settled = Boolean(b.settled_at);
  const refresh = () => router.refresh();
  const close = () => setDialog(null);
  const vendorActive = data.vendor?.status === "active";
  const overBy = overBudget(b.gross_paise, data.available_paise);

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

  const canEdit = mine && ["draft", "returned"].includes(b.approval_status);
  const canCancel = (mine && ["draft", "submitted", "under_review", "returned"].includes(b.approval_status)) || (owner && approved && b.paid_paise === 0 && !settled);
  const n = (k: string) => Number(b[k] ?? 0);

  return (
    <div className="flex flex-col gap-4">
      <Link href="/dashboard/finance/bills" className="font-ui text-[13px] text-ignite-muted hover:text-ignite-ink">
        ← Vendor bills
      </Link>
      <Section
        title={`${billRef(b.ref_no)} · Vendor bill`}
        actions={
          <>
            {canEdit && (
              <Link href={`/dashboard/finance/bills/${b.id}/edit`} className="inline-flex items-center rounded-full border border-ignite-edge/[0.16] px-4 py-2 font-ui text-[13px] font-bold text-ignite-ink hover:bg-ignite-lavender">
                Edit
              </Link>
            )}
            {canEdit && (
              <SmallButton tone="primary" busy={busy} onClick={() => run(submitBill(b.id), "Submitted to the Budget Owner.")}>
                Submit for approval
              </SmallButton>
            )}
            {canCancel && (
              <SmallButton tone="danger" onClick={() => setDialog({ kind: "cancel" })}>
                Cancel
              </SmallButton>
            )}
          </>
        }
      >
        <div className="flex flex-wrap gap-2">
          <StatusBadge set="approval" status={b.approval_status} />
          {approved && <StatusBadge set="payment" status={b.payment_status} />}
          {b.possible_duplicate && <span className="font-ui text-[13px] font-semibold text-ignite-danger">Possible duplicate invoice</span>}
        </div>
        {["returned", "rejected"].includes(b.approval_status) && b.decision_note ? (
          <Notice tone="danger">
            <b>{b.approval_status === "returned" ? "Returned for correction" : "Rejected"}:</b> {String(b.decision_note)}
          </Notice>
        ) : null}
        <p className="m-0 font-ui text-[15px] text-ignite-ink">{b.purpose}</p>
        <Facts
          items={[
            [
              "Vendor",
              owner ? (
                <RowLink href={`/dashboard/finance/vendors/${b.vendor_id}`}>
                  {b.vendor_name}
                  {data.vendor?.ref_no ? ` (${vendorRef(Number(data.vendor.ref_no))})` : ""}
                </RowLink>
              ) : (
                b.vendor_name
              ),
            ],
            ["Vendor GSTIN", data.vendor?.gstin ? String(data.vendor.gstin) : null],
            ["Vendor state", data.vendor?.state ? String(data.vendor.state) : null],
            ["Requester", b.requester_name],
            ["Budget", `${b.category_name} · ${b.line_label}`],
            ["Invoice", <>{b.invoice_no} · <When value={b.invoice_date} /></>],
            ["Due", b.due_date ? <When value={b.due_date} /> : null],
            ["Submitted", b.submitted_at ? <When value={b.submitted_at} time /> : null],
            ["Decided", b.decided_at ? <>{String(b.decided_by_name ?? "—")}, <When value={String(b.decided_at)} time /></> : null],
            ["Remarks", b.remarks ? String(b.remarks) : null],
          ]}
        />
        <div className="grid grid-cols-2 gap-x-6 gap-y-1 rounded-2xl bg-ignite-lavender/40 p-4 font-ui text-[14px] sm:max-w-[420px]">
          <span className="text-ignite-muted">Taxable</span>
          <Money paise={n("taxable_paise")} className="text-right" />
          {n("cgst_paise") > 0 && (
            <>
              <span className="text-ignite-muted">CGST</span>
              <Money paise={n("cgst_paise")} className="text-right" />
              <span className="text-ignite-muted">SGST</span>
              <Money paise={n("sgst_paise")} className="text-right" />
            </>
          )}
          {n("igst_paise") > 0 && (
            <>
              <span className="text-ignite-muted">IGST</span>
              <Money paise={n("igst_paise")} className="text-right" />
            </>
          )}
          {n("other_charges_paise") > 0 && (
            <>
              <span className="text-ignite-muted">Other charges</span>
              <Money paise={n("other_charges_paise")} className="text-right" />
            </>
          )}
          <span className="font-bold">Gross</span>
          <Money paise={b.gross_paise} className="text-right font-bold" />
          {b.tds_paise > 0 && (
            <>
              <span className="text-ignite-muted">TDS</span>
              <span className="text-right tabular-nums">− {formatINR(b.tds_paise)}</span>
            </>
          )}
          {b.other_deductions_paise > 0 && (
            <>
              <span className="text-ignite-muted">Other deductions{b.deduction_note ? ` (${String(b.deduction_note)})` : ""}</span>
              <span className="text-right tabular-nums">− {formatINR(b.other_deductions_paise)}</span>
            </>
          )}
          <span className="font-bold">Net payable</span>
          <Money paise={b.net_paise} className="text-right font-bold" />
        </div>
      </Section>

      {approved && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Net payable" value={formatINR(b.net_paise)} />
          <Stat label="Paid" value={formatINR(b.paid_paise)} tone={b.paid_paise ? "success" : undefined} />
          <Stat label="Written off" value={formatINR(b.writeoff_paise)} />
          <Stat label="Outstanding" value={formatINR(b.outstanding_paise)} tone={b.outstanding_paise ? "warn" : "success"} />
        </div>
      )}

      {owner && b.approval_status === "approved" && data.available_paise !== null && !settled && (
        <Notice tone={data.available_paise < 0 ? "danger" : "neutral"}>
          Available in this subcategory now: <b>{formatINR(data.available_paise)}</b>.
        </Notice>
      )}

      {(owner || data.access.super_admin) && ["submitted", "under_review"].includes(b.approval_status) && (
        <BudgetCheck
          target="bill"
          id={b.id}
          amountPaise={b.gross_paise}
          amountLabel="This bill (gross)"
          lineText={`${b.category_name} · ${b.line_label}`}
          lineBudgetPaise={data.line_budget_paise}
          availablePaise={data.available_paise}
          requests={data.budgetRequests}
          canAsk={owner}
          isSuperAdmin={data.access.super_admin}
          title={`${billRef(b.ref_no)} ${String(b.vendor_name ?? "")}, invoice ${String(b.invoice_no ?? "")}`}
        />
      )}

      {owner && ["submitted", "under_review"].includes(b.approval_status) && (
        <Section title="Your decision">
          {overBy > 0 && <Notice tone="danger">Approve is off until the subcategory covers the full bill: {formatINR(overBy)} is outside the budget (see the budget check above).</Notice>}
          {!vendorActive && <Notice tone="danger">The vendor isn&apos;t active (verified). Verify the vendor before approving.</Notice>}
          <div className="flex flex-wrap gap-2">
            {b.approval_status === "submitted" && (
              <SmallButton busy={busy} onClick={() => run(decideBill(b.id, "review", ""), "Marked under review.")}>
                Start review
              </SmallButton>
            )}
            <SmallButton tone="success" disabled={overBy > 0} onClick={() => setDialog({ kind: "decide", decision: "approve" })}>
              Approve {formatINR(b.gross_paise)}
            </SmallButton>
            <SmallButton onClick={() => setDialog({ kind: "decide", decision: "return" })}>Return for correction</SmallButton>
            <SmallButton tone="danger" onClick={() => setDialog({ kind: "decide", decision: "reject" })}>
              Reject
            </SmallButton>
          </div>
        </Section>
      )}

      <Section title="Invoice and documents">
        <FileList files={data.files} canRemove={(f) => f.uploaded_by === data.callerId} onChanged={refresh} />
        {((mine && ["draft", "returned", "submitted"].includes(b.approval_status)) || (owner && !["rejected", "cancelled"].includes(b.approval_status))) && (
          <FileUploader to={{ target: "bill", targetId: b.id }} kinds={["invoice", "supporting", "other"]} defaultKind="invoice" onUploaded={refresh} compact />
        )}
      </Section>

      {owner && approved && (
        <InstructionPanel
          target="bill"
          id={b.id}
          instructions={data.instructions}
          financeEmail={data.financeEmail}
          canGenerate={!settled && b.outstanding_paise > 0 && vendorActive}
          blockedReason={
            settled ? "The bill is settled." : !vendorActive ? "The vendor's bank details are awaiting verification. Verify the vendor, then generate the email." : undefined
          }
        />
      )}

      {approved && (
        <Section
          title="Payments to the vendor"
          actions={
            owner &&
            !settled && (
              <>
                <SmallButton tone="primary" onClick={() => setDialog({ kind: "pay" })}>
                  <Plus className="h-3.5 w-3.5" /> Record payment
                </SmallButton>
                <Select aria-label="Set payment status" value="" onChange={(e) => e.target.value && setDialog({ kind: "pay_status", status: e.target.value as "processing" | "on_hold" | "failed" })} className="w-auto py-2 text-[13px]">
                  <option value="">Payment status…</option>
                  <option value="processing">Processing</option>
                  <option value="on_hold">On hold</option>
                  <option value="failed">Failed</option>
                </Select>
                {b.paid_paise > 0 && <SmallButton onClick={() => setDialog({ kind: "writeoff" })}>Write off the rest</SmallButton>}
              </>
            )
          }
        >
          {data.payments.length === 0 ? (
            <p className="m-0 font-ui text-[14px] text-ignite-muted">Not paid yet. The bill counts as spent once it is fully paid.</p>
          ) : (
            <div className="flex flex-col gap-3">
              {data.payments.map((p) => (
                <div key={p.id} className="flex flex-col gap-2 rounded-xl border border-ignite-edge/[0.08] p-3">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-ui text-[14px]">
                    <b>{paymentRef(p.ref_no)}</b>
                    <Money paise={p.amount_paise} className={p.status === "reversed" ? "line-through" : "font-semibold"} />
                    <span className="text-ignite-muted">
                      <When value={p.paid_on} /> · {PAYMENT_METHOD_LABELS[p.mode] ?? p.mode} · UTR {p.utr}
                      {p.finance_ref ? ` · ${p.finance_ref}` : ""}
                      {p.deduction_note ? ` · ${p.deduction_note}` : ""}
                    </span>
                    {p.status === "reversed" && <span className="text-ignite-danger">reversed: {p.reversal_reason}</span>}
                    {owner && p.status === "confirmed" && (
                      <span className="ml-auto">
                        <SmallButton tone="danger" onClick={() => setDialog({ kind: "pay_reverse", id: p.id })}>
                          Reverse
                        </SmallButton>
                      </span>
                    )}
                  </div>
                  <FileList files={p.files} canRemove={() => false} onChanged={refresh} />
                  {owner && p.status === "confirmed" && <FileUploader to={{ target: "bill_payment", targetId: p.id }} kinds={["payment_proof"]} defaultKind="payment_proof" onUploaded={refresh} compact />}
                </div>
              ))}
              {data.adjustments.map((j) => (
                <div key={j.id} className="flex flex-wrap items-center gap-x-3 rounded-xl border border-ignite-edge/[0.08] p-3 font-ui text-[14px]">
                  <b>Write-off</b>
                  <Money paise={j.amount_paise} className="font-semibold" />
                  <span className="text-ignite-muted">
                    {j.reason}
                    {j.approval_ref ? ` · ${j.approval_ref}` : ""} · {j.created_by_name} · <When value={j.created_at} />
                  </span>
                </div>
              ))}
            </div>
          )}
          {settled && (
            <Notice tone="success">
              Settled on <When value={b.settled_at} time />: {formatINR(b.gross_paise)} counted as spent.
            </Notice>
          )}
        </Section>
      )}

      <Section title="History">
        <HistoryList rows={data.history} />
      </Section>

      {dialog?.kind === "decide" && (
        <NoteModal
          title={dialog.decision === "approve" ? `Approve ${billRef(b.ref_no)}` : dialog.decision === "reject" ? "Reject this bill" : "Return for correction"}
          label={dialog.decision === "approve" ? "Note" : dialog.decision === "reject" ? "Reason" : "What needs correcting"}
          required={dialog.decision !== "approve"}
          confirmLabel={dialog.decision === "approve" ? "Approve" : dialog.decision === "reject" ? "Reject" : "Return"}
          tone={dialog.decision === "reject" ? "danger" : dialog.decision === "approve" ? "success" : "primary"}
          onClose={close}
          onSubmit={(note) => run(decideBill(b.id, dialog.decision, note), dialog.decision === "approve" ? "Approved. Generate the payment email next." : "Done.")}
        >
          {dialog.decision === "approve" && <Notice>Approving commits {formatINR(b.gross_paise)} against the budget until the bill is paid.</Notice>}
        </NoteModal>
      )}
      {dialog?.kind === "cancel" && <NoteModal title="Cancel this bill" label="Reason" confirmLabel="Cancel bill" tone="danger" onClose={close} onSubmit={(note) => run(cancelBill(b.id, note), "Cancelled.")} />}
      {dialog?.kind === "pay" && (
        <PaymentModal
          title="Record a payment to the vendor"
          max={b.outstanding_paise}
          modes={BILL_PAYMENT_MODES}
          onClose={close}
          onSubmit={async (v, file) => {
            setBusy(true);
            const res = await recordBillPayment(b.id, { amountPaise: v.amountPaise, paidOn: v.paidOn, mode: v.mode as (typeof BILL_PAYMENT_MODES)[number], utr: v.utr, financeRef: v.financeRef, deductionNote: v.remarks });
            if (res.success && file) await uploadFinanceFile(file, "payment_proof", { target: "bill_payment", targetId: res.id });
            setBusy(false);
            if (!res.success) {
              toast.error(res.error);
              return false;
            }
            toast.success(v.amountPaise >= b.outstanding_paise ? "Paid in full: the bill now counts as spent." : "Part payment recorded.");
            refresh();
            return true;
          }}
        />
      )}
      {dialog?.kind === "pay_reverse" && (
        <NoteModal title="Reverse this payment" label="Reason (e.g. bounced, wrong account)" confirmLabel="Reverse" tone="danger" onClose={close} onSubmit={(note) => run(reverseBillPayment(dialog.id, note), "Payment reversed.")} />
      )}
      {dialog?.kind === "pay_status" && (
        <NoteModal
          title={`Set payment status: ${dialog.status.replace("_", " ")}`}
          required={dialog.status !== "processing"}
          confirmLabel="Save"
          onClose={close}
          onSubmit={(note) => run(setPaymentStatus("bill", b.id, dialog.status, note), "Payment status updated.")}
        />
      )}
      {dialog?.kind === "writeoff" && <WriteOffModal outstanding={b.outstanding_paise} onClose={close} onSubmit={(amt, reason, ref) => run(adjustBill(b.id, amt, reason, ref), "Written off.")} />}
    </div>
  );
}

function WriteOffModal({ outstanding, onClose, onSubmit }: { outstanding: number; onClose: () => void; onSubmit: (amt: number, reason: string, ref: string) => Promise<boolean> }) {
  const [amt, setAmt] = useState<number | null>(outstanding);
  const [reason, setReason] = useState("");
  const [ref, setRef] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Modal title="Write off the unpaid balance" onClose={onClose} busy={busy}>
      <Notice>Use when the vendor accepts less than the net payable (e.g. a settlement discount). Needs written authority.</Notice>
      <Field label="Amount" hint={`Outstanding: ${formatINR(outstanding)}.`}>
        <MoneyInput value={amt} onChange={setAmt} />
      </Field>
      <Field label="Reason">
        <TextArea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={500} />
      </Field>
      <Field label="Approval reference">
        <TextInput value={ref} onChange={(e) => setRef(e.target.value)} maxLength={120} />
      </Field>
      <div className="flex justify-end gap-2">
        <SmallButton onClick={onClose} disabled={busy}>
          Cancel
        </SmallButton>
        <SmallButton
          tone="primary"
          busy={busy}
          disabled={!amt || amt > outstanding || reason.trim().length < 5 || ref.trim().length < 2}
          onClick={async () => {
            setBusy(true);
            const ok = await onSubmit(amt!, reason, ref);
            setBusy(false);
            if (ok) onClose();
          }}
        >
          Write off
        </SmallButton>
      </div>
    </Modal>
  );
}
