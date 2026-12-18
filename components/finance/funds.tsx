"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Pencil, Plus, Trash2 } from "lucide-react";
import {
  addFundReceipt,
  deleteFundReceipt,
  listAttachedFiles,
  saveFunder,
  type ExpenseFile,
  type FundReceiptRow,
  type FunderRow,
} from "@/app/actions/finance";
import { Field, Panel, SectionLabel, Select, TextArea, TextInput } from "@/components/admin/ui";
import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import { EmptyState, Modal, MoneyInput, SmallButton, Stat } from "@/components/finance/ui";
import { FileList, FileUploader, uploadFinanceFile } from "@/components/finance/files";
import { PAYMENT_MODE_LABELS, formatDate, formatINR, formatINRShort, todayIst } from "@/lib/finance";

/** Finance → Funds received: who funds the event, and each transfer that arrived. */
export function FundsView({
  data,
}: {
  data: {
    callerRole: string;
    funders: FunderRow[];
    receipts: FundReceiptRow[];
    approvedTotalPaise: number;
    spentPaise: number;
    committedPaise: number;
  };
}) {
  const router = useRouter();
  const [funder, setFunder] = useState<Partial<FunderRow> | null>(null);
  const [receipt, setReceipt] = useState(false);
  const [removing, setRemoving] = useState<FundReceiptRow | null>(null);
  const [docs, setDocs] = useState<{ r: FundReceiptRow; files: ExpenseFile[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const committed = data.funders.reduce((a, f) => a + f.committed_paise, 0);
  const received = data.receipts.reduce((a, r) => a + r.amount_paise, 0);
  const refresh = () => router.refresh();

  async function showDocs(r: FundReceiptRow) {
    const res = await listAttachedFiles("fund_receipt", r.id);
    if (!res.success) return toast.error(res.error);
    setDocs({ r, files: res.files });
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Approved budget" value={formatINRShort(data.approvedTotalPaise)} hint={formatINR(data.approvedTotalPaise)} />
        <Stat
          label="Committed by funders"
          value={formatINRShort(committed)}
          tone={committed && committed < data.approvedTotalPaise ? "warn" : undefined}
          hint={committed < data.approvedTotalPaise ? `${formatINR(data.approvedTotalPaise - committed)} not yet covered` : "Covers the budget"}
        />
        <Stat label="Received" value={formatINRShort(received)} hint={`${formatINR(Math.max(0, committed - received))} still to come`} />
        <Stat
          label="Spent + committed"
          value={formatINRShort(data.spentPaise + data.committedPaise)}
          tone={data.spentPaise + data.committedPaise > received ? "warn" : undefined}
          hint={data.spentPaise + data.committedPaise > received ? "More than received so far" : "Within funds received"}
        />
      </div>

      <Panel className="flex flex-col gap-3 p-4 sm:p-5">
        <div className="flex items-center justify-between">
          <SectionLabel>Funders</SectionLabel>
          <SmallButton onClick={() => setFunder({})}>
            <Plus className="h-4 w-4" /> Add funder
          </SmallButton>
        </div>
        {data.funders.length === 0 ? (
          <p className="m-0 font-ui text-[14px] text-ignite-muted">Add who funds the event (e.g. Gadgeon, IEEE SPS Kerala Chapter) and how much each committed.</p>
        ) : (
          data.funders.map((f) => (
            <div key={f.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-ignite-edge/[0.06] pt-2 first:border-0 first:pt-0">
              <div className="flex flex-col">
                <span className="font-ui text-[15px] font-bold text-ignite-ink">{f.name}</span>
                {f.notes && <span className="font-ui text-[13px] text-ignite-muted">{f.notes}</span>}
              </div>
              <div className="flex items-center gap-3 font-ui text-[14px] tabular-nums">
                <span className="text-ignite-muted">
                  {formatINR(f.received_paise)} of {formatINR(f.committed_paise)} received
                </span>
                <button type="button" onClick={() => setFunder(f)} aria-label={`Edit ${f.name}`} className="text-ignite-muted hover:text-ignite-ink">
                  <Pencil className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))
        )}
      </Panel>

      <div className="flex items-center justify-between">
        <SectionLabel>Transfers received</SectionLabel>
        <SmallButton tone="primary" onClick={() => setReceipt(true)} disabled={!data.funders.length}>
          <Plus className="h-4 w-4" /> Record a transfer
        </SmallButton>
      </div>
      {data.receipts.length === 0 ? (
        <EmptyState>No money received yet.</EmptyState>
      ) : (
        <Panel className="flex flex-col p-2">
          {data.receipts.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl px-3 py-2.5 hover:bg-ignite-lavender/40">
              <span className="w-[96px] font-ui text-[13px] text-ignite-muted">{formatDate(r.received_on)}</span>
              <span className="min-w-0 flex-1 font-ui text-[14px] text-ignite-ink">
                <strong>{r.funder_name}</strong> · {PAYMENT_MODE_LABELS[r.mode] ?? r.mode}
                {r.reference ? ` · ${r.reference}` : ""}
                {r.notes ? <span className="text-ignite-muted"> · {r.notes}</span> : null}
              </span>
              <span className="font-ui text-[15px] font-semibold tabular-nums text-ignite-ink">{formatINR(r.amount_paise)}</span>
              <button type="button" onClick={() => showDocs(r)} className={`font-ui text-[13px] font-semibold underline-offset-2 hover:underline ${r.file_count ? "text-ignite-ink" : "text-ignite-warn"}`}>
                {r.file_count ? `${r.file_count} proof${r.file_count === 1 ? "" : "s"}` : "Add proof"}
              </button>
              {data.callerRole === "super_admin" && (
                <button type="button" onClick={() => setRemoving(r)} aria-label="Delete transfer" className="text-ignite-muted hover:text-ignite-danger">
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>
          ))}
        </Panel>
      )}

      {funder && (
        <FunderDialog
          funder={funder}
          onClose={() => setFunder(null)}
          onDone={() => {
            setFunder(null);
            refresh();
          }}
        />
      )}
      {receipt && (
        <ReceiptDialog
          funders={data.funders}
          onClose={() => setReceipt(false)}
          onDone={() => {
            setReceipt(false);
            refresh();
          }}
        />
      )}
      {docs && (
        <Modal title={`Proof: ${docs.r.funder_name}, ${formatINR(docs.r.amount_paise)}`} onClose={() => { setDocs(null); refresh(); }}>
          <FileList files={docs.files} canRemove={() => true} onChanged={() => showDocs(docs.r)} />
          <FileUploader to={{ target: "fund_receipt", targetId: docs.r.id }} defaultKind="payment_proof" kinds={["payment_proof", "other"]} onUploaded={() => showDocs(docs.r)} />
        </Modal>
      )}
      {removing && (
        <ConfirmDialog
          title="Delete this transfer?"
          confirmLabel="Delete"
          busy={busy}
          onConfirm={async () => {
            setBusy(true);
            const res = await deleteFundReceipt(removing.id);
            setBusy(false);
            if (!res.success) return toast.error(res.error);
            setRemoving(null);
            refresh();
          }}
          onCancel={() => setRemoving(null)}
        >
          <p className="m-0">
            {formatINR(removing.amount_paise)} from {removing.funder_name} on {formatDate(removing.received_on)}, and its proof files.
          </p>
        </ConfirmDialog>
      )}
    </div>
  );
}

function FunderDialog({ funder, onClose, onDone }: { funder: Partial<FunderRow>; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState(funder.name ?? "");
  const [committed, setCommitted] = useState<number | null>(funder.committed_paise ?? null);
  const [notes, setNotes] = useState(funder.notes ?? "");
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true);
    const res = await saveFunder({ id: funder.id ?? null, name, committedPaise: committed ?? 0, notes });
    setBusy(false);
    if (!res.success) return toast.error(res.error);
    toast.success("Funder saved.");
    onDone();
  }
  return (
    <Modal title={funder.id ? "Edit funder" : "Add funder"} onClose={onClose} busy={busy}>
      <Field label="Name">
        <TextInput value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="e.g. Gadgeon" />
      </Field>
      <Field label="Amount committed">
        <MoneyInput value={committed} onChange={setCommitted} ariaLabel="Amount committed" />
      </Field>
      <Field label="Notes (optional)">
        <TextArea rows={2} maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Covers prize money" />
      </Field>
      <div className="flex justify-end gap-2">
        <SmallButton onClick={onClose}>Cancel</SmallButton>
        <SmallButton tone="primary" busy={busy} onClick={go}>
          Save
        </SmallButton>
      </div>
    </Modal>
  );
}

function ReceiptDialog({ funders, onClose, onDone }: { funders: FunderRow[]; onClose: () => void; onDone: () => void }) {
  const [funderId, setFunderId] = useState(funders[0]?.id ?? "");
  const [amount, setAmount] = useState<number | null>(null);
  const [receivedOn, setReceivedOn] = useState(todayIst());
  const [mode, setMode] = useState<"bank" | "upi" | "cheque" | "cash" | "other">("bank");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  async function go() {
    if (!amount) return toast.error("Enter the amount.");
    setBusy(true);
    const res = await addFundReceipt({ funderId, amountPaise: amount, receivedOn, mode, reference, notes });
    if (res.success && file) await uploadFinanceFile(file, "payment_proof", { target: "fund_receipt", targetId: res.id });
    setBusy(false);
    if (!res.success) return toast.error(res.error);
    toast.success("Transfer recorded.");
    onDone();
  }
  return (
    <Modal title="Record money received" onClose={onClose} busy={busy}>
      <Field label="From">
        <Select value={funderId} onChange={(e) => setFunderId(e.target.value)}>
          {funders.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </Select>
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Amount">
          <MoneyInput value={amount} onChange={setAmount} ariaLabel="Amount received" />
        </Field>
        <Field label="Received on">
          <TextInput type="date" value={receivedOn} max={todayIst()} onChange={(e) => setReceivedOn(e.target.value)} />
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="How">
          <Select value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
            <option value="bank">Bank transfer</option>
            <option value="upi">UPI</option>
            <option value="cheque">Cheque</option>
            <option value="cash">Cash</option>
            <option value="other">Other</option>
          </Select>
        </Field>
        <Field label="UTR / cheque no.">
          <TextInput value={reference} maxLength={100} onChange={(e) => setReference(e.target.value)} />
        </Field>
      </div>
      <Field label="Notes (optional)">
        <TextInput value={notes} maxLength={500} onChange={(e) => setNotes(e.target.value)} />
      </Field>
      <Field label="Proof (optional)" hint="Bank statement line or transfer screenshot.">
        <input type="file" accept="application/pdf,image/*" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="font-ui text-[14px]" />
      </Field>
      <div className="flex justify-end gap-2">
        <SmallButton onClick={onClose}>Cancel</SmallButton>
        <SmallButton tone="primary" busy={busy} onClick={go}>
          Record
        </SmallButton>
      </div>
    </Modal>
  );
}
