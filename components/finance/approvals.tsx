"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, Paperclip } from "lucide-react";
import { decideExpense, decideReallocation, type ApprovalsData, type ExpenseRow } from "@/app/actions/finance";
import { Field, Panel, TextArea } from "@/components/admin/ui";
import { EmptyState, Modal, SmallButton } from "@/components/finance/ui";
import { expenseRef, formatDateTime, formatINR } from "@/lib/finance";

/** Finance → Approvals: spend requests, bills to verify, reallocations. */
export function ApprovalsView({ data }: { data: ApprovalsData }) {
  const router = useRouter();
  const lineById = new Map(data.lines.map((l) => [l.id, l]));
  const isSuper = data.callerRole === "super_admin";
  const [reallocDialog, setReallocDialog] = useState<{ id: string; approve: boolean } | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  async function decideRealloc() {
    if (!reallocDialog) return;
    setBusy(true);
    const res = await decideReallocation(reallocDialog.id, reallocDialog.approve, note);
    setBusy(false);
    if (!res.success) return toast.error(res.error);
    toast.success(reallocDialog.approve ? "Reallocation approved." : "Reallocation rejected.");
    setReallocDialog(null);
    setNote("");
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-5">
      <Section title="Spend requests" hint="Approving commits the estimate against the line, so nobody overspends it." count={data.requests.length}>
        {data.requests.length === 0 ? (
          <EmptyState>No requests waiting.</EmptyState>
        ) : (
          data.requests.map((e) => <ApprovalCard key={e.id} e={e} data={data} line={e.line_id ? lineById.get(e.line_id) : undefined} />)
        )}
      </Section>

      <Section title="Bills to verify" hint="Check the bill matches the amount and is readable, then verify." count={data.bills.length}>
        {data.bills.length === 0 ? (
          <EmptyState>No bills waiting.</EmptyState>
        ) : (
          data.bills.map((e) => <ApprovalCard key={e.id} e={e} data={data} line={e.line_id ? lineById.get(e.line_id) : undefined} />)
        )}
      </Section>

      <Section
        title="Budget reallocations"
        hint={isSuper ? "Moving money between lines. The total budget doesn't change." : "Only the super-admin approves these."}
        count={data.reallocations.length}
      >
        {data.reallocations.length === 0 ? (
          <EmptyState>No reallocations waiting.</EmptyState>
        ) : (
          data.reallocations.map((r) => (
            <Panel key={r.id} className="flex flex-col gap-2 p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-ui text-[15px] font-bold text-ignite-ink">{formatINR(r.amount_paise)}</span>
                <span className="font-ui text-[12px] text-ignite-muted">
                  {r.requested_by_name} · {formatDateTime(r.requested_at)}
                </span>
              </div>
              <span className="font-ui text-[14px] text-ignite-ink-soft">
                From <strong>{r.from_label}</strong> ({formatINR(r.from_remaining_paise)} left) to <strong>{r.to_label}</strong>
              </span>
              <span className="font-ui text-[14px] text-ignite-ink">{r.reason}</span>
              {r.from_remaining_paise < r.amount_paise && (
                <span className="font-ui text-[13px] font-semibold text-ignite-danger">The source line doesn&apos;t have that much left.</span>
              )}
              {isSuper && (
                <div className="flex gap-2">
                  <SmallButton tone="success" onClick={() => setReallocDialog({ id: r.id, approve: true })}>
                    Approve
                  </SmallButton>
                  <SmallButton tone="danger" onClick={() => setReallocDialog({ id: r.id, approve: false })}>
                    Reject
                  </SmallButton>
                </div>
              )}
            </Panel>
          ))
        )}
      </Section>

      {reallocDialog && (
        <Modal title={reallocDialog.approve ? "Approve reallocation" : "Reject reallocation"} onClose={() => setReallocDialog(null)} busy={busy}>
          <Field label="Note (optional)">
            <TextArea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <div className="flex justify-end gap-2">
            <SmallButton onClick={() => setReallocDialog(null)}>Close</SmallButton>
            <SmallButton tone={reallocDialog.approve ? "success" : "danger"} busy={busy} onClick={decideRealloc}>
              {reallocDialog.approve ? "Approve" : "Reject"}
            </SmallButton>
          </div>
        </Modal>
      )}
    </div>
  );
}

function Section({ title, hint, count, children }: { title: string; hint: string; count: number; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5">
      <div className="flex flex-col gap-0.5">
        <h2 className="m-0 font-display text-[18px] font-bold text-ignite-ink">
          {title} {count > 0 && <span className="text-ignite-muted">({count})</span>}
        </h2>
        <p className="m-0 font-ui text-[13px] text-ignite-muted">{hint}</p>
      </div>
      {children}
    </section>
  );
}

function ApprovalCard({ e, data, line }: { e: ExpenseRow; data: ApprovalsData; line?: ApprovalsData["lines"][number] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const own = e.submitted_by === data.callerId;
  const amount = e.amount_paise ?? e.estimate_paise ?? 0;
  const overLimit = amount > data.approvalLimitPaise;
  // remaining already counts this one when it's a submitted bill.
  const leftAfter = line ? line.remaining_paise + (e.status === "submitted" ? amount : 0) - amount : null;
  const overBudget = leftAfter !== null && leftAfter < 0;
  const needsSuper = (overLimit || overBudget) && data.callerRole !== "super_admin";
  const missingBill = e.status === "submitted" && e.bill_count === 0;

  async function approve() {
    setBusy(true);
    const res = await decideExpense(e.id, "approve", "");
    setBusy(false);
    if (!res.success) return toast.error(res.error, { duration: 8000 });
    toast.success(res.status === "approved" ? `${expenseRef(e.ref_no)} approved.` : `${expenseRef(e.ref_no)} verified.`);
    router.refresh();
  }

  return (
    <Panel className="flex flex-col gap-2.5 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <Link href={`/dashboard/finance/bills/${e.id}`} className="flex min-w-0 flex-col gap-0.5">
          <span className="font-ui text-[12px] font-bold text-ignite-muted">
            {expenseRef(e.ref_no)} · {e.submitted_by_name} · {formatDateTime(e.created_at)}
          </span>
          <span className="font-ui text-[16px] font-bold text-ignite-ink hover:underline">{e.title}</span>
          <span className="font-ui text-[13px] text-ignite-muted">
            {e.category_name}
            {e.line_label ? ` · ${e.line_label}` : ""}
            {e.vendor_name ? ` · ${e.vendor_name}` : ""}
          </span>
        </Link>
        <div className="flex flex-col items-end">
          <span className="font-display text-[20px] font-bold tabular-nums text-ignite-ink">{formatINR(amount)}</span>
          {e.status === "submitted" && e.estimate_paise !== null && e.amount_paise !== null && e.amount_paise !== e.estimate_paise && (
            <span className={`font-ui text-[12px] ${e.amount_paise > e.estimate_paise ? "font-semibold text-ignite-warn" : "text-ignite-muted"}`}>
              Approved estimate {formatINR(e.estimate_paise)}
            </span>
          )}
        </div>
      </div>

      <div className="flex flex-wrap gap-x-4 gap-y-1 font-ui text-[13px]">
        {line ? (
          <span className={overBudget ? "font-semibold text-ignite-danger" : "text-ignite-muted"}>
            Line: {formatINR(leftAfter)} left after this
          </span>
        ) : (
          <span className="font-semibold text-ignite-warn">No budget line yet: open it to choose one</span>
        )}
        {e.status === "submitted" && (
          <span className={missingBill ? "font-semibold text-ignite-danger" : "text-ignite-muted"}>
            <Paperclip className="mr-1 inline h-3.5 w-3.5" />
            {missingBill ? "No bill attached" : `${e.file_count} file${e.file_count === 1 ? "" : "s"}`}
          </span>
        )}
        {overLimit && <span className="font-semibold text-ignite-warn">Above the approval limit</span>}
        {e.paid_by === "self" && e.status === "submitted" && <span className="text-ignite-muted">Reimburse {e.submitted_by_name}</span>}
      </div>

      {needsSuper && (
        <p className="m-0 flex items-center gap-1.5 font-ui text-[13px] font-semibold text-ignite-danger">
          <AlertTriangle className="h-3.5 w-3.5" /> Needs the super-admin{overBudget ? " (over the line's budget)" : ""}.
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        {own ? (
          <span className="font-ui text-[13px] text-ignite-muted">You submitted this; someone else must approve it.</span>
        ) : (
          <SmallButton tone="success" busy={busy} onClick={approve} disabled={!line || missingBill}>
            {e.status === "requested" ? "Approve" : "Verify"}
          </SmallButton>
        )}
        <Link
          href={`/dashboard/finance/bills/${e.id}`}
          className="inline-flex items-center rounded-full border border-ignite-edge/[0.16] px-4 py-2 font-ui text-[13px] font-bold text-ignite-ink hover:bg-ignite-lavender"
        >
          {e.status === "submitted" ? "Check the bill" : "Open"}
        </Link>
      </div>
    </Panel>
  );
}
