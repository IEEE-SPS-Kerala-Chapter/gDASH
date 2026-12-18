"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { createAdvance, listAttachedFiles, updateAdvance, type AdvanceRow, type ExpenseFile } from "@/app/actions/finance";
import { Field, Panel, Select, TextInput } from "@/components/admin/ui";
import { EmptyState, Modal, MoneyInput, SmallButton } from "@/components/finance/ui";
import { FileList, FileUploader } from "@/components/finance/files";
import { roleLabel } from "@/lib/roles";
import { advanceRef, formatDate, formatINR, todayIst } from "@/lib/finance";

/**
 * Finance → Cash advances: cash handed to someone before they buy. They
 * submit bills against it from My claims ("paid from my cash advance") and
 * hand back what's left; finance settles it when it balances.
 */
export function AdvancesView({
  data,
}: {
  data: { callerId: string; advances: AdvanceRow[]; staff: { id: string; name: string; role: string }[] };
}) {
  const router = useRouter();
  const [giving, setGiving] = useState(false);
  const [settling, setSettling] = useState<AdvanceRow | null>(null);
  const [docs, setDocs] = useState<{ adv: AdvanceRow; files: ExpenseFile[] } | null>(null);
  const open = data.advances.filter((a) => !a.settled_at);
  const closed = data.advances.filter((a) => a.settled_at);

  async function showDocs(adv: AdvanceRow) {
    const res = await listAttachedFiles("advance", adv.id);
    if (!res.success) return toast.error(res.error);
    setDocs({ adv, files: res.files });
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="m-0 max-w-[640px] font-ui text-[14px] text-ignite-muted">
          Cash given before buying. The holder submits bills against it from My claims; settle it once bills plus cash returned equal the advance.
        </p>
        <SmallButton tone="primary" onClick={() => setGiving(true)}>
          <Plus className="h-4 w-4" /> Give an advance
        </SmallButton>
      </div>

      {open.length === 0 ? (
        <EmptyState>No open advances.</EmptyState>
      ) : (
        open.map((a) => (
          <Panel key={a.id} className="flex flex-col gap-2 p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex flex-col">
                <span className="font-ui text-[12px] font-bold text-ignite-muted">
                  {advanceRef(a.ref_no)} · {formatDate(a.given_on)} · {a.mode.toUpperCase()}
                  {a.reference ? ` ${a.reference}` : ""}
                </span>
                <span className="font-ui text-[16px] font-bold text-ignite-ink">{a.holder_name}</span>
                <span className="font-ui text-[14px] text-ignite-ink-soft">{a.purpose}</span>
              </div>
              <div className="flex flex-col items-end">
                <span className="font-display text-[20px] font-bold tabular-nums text-ignite-ink">{formatINR(a.amount_paise)}</span>
                <span className={`font-ui text-[13px] font-semibold ${a.balance_paise > 0 ? "text-ignite-warn" : "text-ignite-success"}`}>
                  {formatINR(a.balance_paise)} still with them
                </span>
              </div>
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 font-ui text-[13px] text-ignite-muted">
              <span>Bills accepted: {formatINR(a.spent_paise)}</span>
              {a.pending_paise > 0 && <span className="text-ignite-warn">Bills to verify: {formatINR(a.pending_paise)}</span>}
              <span>Cash returned: {formatINR(a.returned_paise)}</span>
              {a.open_bills > 0 && <span>{a.open_bills} open bill{a.open_bills === 1 ? "" : "s"}</span>}
            </div>
            <div className="flex flex-wrap gap-2">
              {a.holder_id !== data.callerId && <SmallButton onClick={() => setSettling(a)}>Record cash returned / settle</SmallButton>}
              <SmallButton onClick={() => showDocs(a)}>Documents</SmallButton>
            </div>
          </Panel>
        ))
      )}

      {closed.length > 0 && (
        <Panel className="flex flex-col gap-1 p-4">
          <span className="font-ui text-[12px] font-bold uppercase tracking-[0.14em] text-ignite-ink-soft">Settled</span>
          {closed.map((a) => (
            <div key={a.id} className="flex flex-wrap justify-between gap-2 py-1 font-ui text-[14px]">
              <span className="text-ignite-ink">
                {advanceRef(a.ref_no)} · {a.holder_name} · {a.purpose}
              </span>
              <span className="text-ignite-muted">
                {formatINR(a.amount_paise)} · bills {formatINR(a.spent_paise)} · returned {formatINR(a.returned_paise)} · {formatDate(a.settled_at)}
              </span>
            </div>
          ))}
        </Panel>
      )}

      {giving && (
        <GiveDialog
          staff={data.staff.filter((s) => s.id !== data.callerId)}
          onClose={() => setGiving(false)}
          onDone={() => {
            setGiving(false);
            router.refresh();
          }}
        />
      )}
      {settling && (
        <SettleDialog
          adv={settling}
          onClose={() => setSettling(null)}
          onDone={() => {
            setSettling(null);
            router.refresh();
          }}
        />
      )}
      {docs && (
        <Modal title={`${advanceRef(docs.adv.ref_no)} documents`} onClose={() => setDocs(null)}>
          <p className="m-0 font-ui text-[13px] text-ignite-muted">The holder&apos;s signed acknowledgement, or the transfer screenshot.</p>
          <FileList files={docs.files} canRemove={() => true} onChanged={() => showDocs(docs.adv)} />
          <FileUploader to={{ target: "advance", targetId: docs.adv.id }} defaultKind="acknowledgement" kinds={["acknowledgement", "payment_proof", "other"]} onUploaded={() => showDocs(docs.adv)} />
        </Modal>
      )}
    </div>
  );
}

function GiveDialog({ staff, onClose, onDone }: { staff: { id: string; name: string; role: string }[]; onClose: () => void; onDone: () => void }) {
  const [holderId, setHolderId] = useState("");
  const [amount, setAmount] = useState<number | null>(null);
  const [purpose, setPurpose] = useState("");
  const [givenOn, setGivenOn] = useState(todayIst());
  const [mode, setMode] = useState<"cash" | "upi" | "bank" | "other">("cash");
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);

  async function go() {
    if (!holderId || !amount) return toast.error("Choose the person and the amount.");
    setBusy(true);
    const res = await createAdvance({ holderId, amountPaise: amount, purpose, givenOn, mode, reference });
    setBusy(false);
    if (!res.success) return toast.error(res.error);
    toast.success("Advance recorded. They've been notified.");
    onDone();
  }

  return (
    <Modal title="Give a cash advance" onClose={onClose} busy={busy}>
      <Field label="Given to">
        <Select value={holderId} onChange={(e) => setHolderId(e.target.value)}>
          <option value="">Choose…</option>
          {staff.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} ({roleLabel(s.role)})
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Amount">
        <MoneyInput value={amount} onChange={setAmount} ariaLabel="Amount" />
      </Field>
      <Field label="For">
        <TextInput value={purpose} maxLength={200} onChange={(e) => setPurpose(e.target.value)} placeholder="e.g. Logistics: tape, rope, cable ties" />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Given on">
          <TextInput type="date" value={givenOn} max={todayIst()} onChange={(e) => setGivenOn(e.target.value)} />
        </Field>
        <Field label="How">
          <Select value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
            <option value="cash">Cash</option>
            <option value="upi">UPI</option>
            <option value="bank">Bank transfer</option>
            <option value="other">Other</option>
          </Select>
        </Field>
      </div>
      {mode !== "cash" && (
        <Field label="UTR / reference">
          <TextInput value={reference} maxLength={100} onChange={(e) => setReference(e.target.value)} />
        </Field>
      )}
      <div className="flex justify-end gap-2">
        <SmallButton onClick={onClose}>Cancel</SmallButton>
        <SmallButton tone="primary" busy={busy} onClick={go}>
          Record advance
        </SmallButton>
      </div>
    </Modal>
  );
}

function SettleDialog({ adv, onClose, onDone }: { adv: AdvanceRow; onClose: () => void; onDone: () => void }) {
  const [returned, setReturned] = useState<number | null>(adv.returned_paise);
  const [busy, setBusy] = useState(false);
  const left = adv.amount_paise - adv.spent_paise - (returned ?? 0);

  async function go(settle: boolean) {
    setBusy(true);
    const res = await updateAdvance(adv.id, returned ?? 0, settle);
    setBusy(false);
    if (!res.success) return toast.error(res.error);
    toast.success(settle ? "Advance settled." : "Saved.");
    onDone();
  }

  return (
    <Modal title={`${advanceRef(adv.ref_no)}: ${adv.holder_name}`} onClose={onClose} busy={busy}>
      <div className="flex flex-col gap-1 font-ui text-[14px] text-ignite-ink-soft">
        <span>Advance: {formatINR(adv.amount_paise)}</span>
        <span>Bills accepted against it: {formatINR(adv.spent_paise)}</span>
        {adv.pending_paise > 0 && <span className="text-ignite-warn">Still to verify: {formatINR(adv.pending_paise)}. Decide on these before settling.</span>}
      </div>
      <Field label="Cash returned so far">
        <MoneyInput value={returned} onChange={setReturned} ariaLabel="Cash returned" />
      </Field>
      <p className={`m-0 font-ui text-[14px] font-semibold ${left === 0 ? "text-ignite-success" : "text-ignite-warn"}`}>
        {left === 0 ? "It balances: you can settle it." : left > 0 ? `${formatINR(left)} still unaccounted for.` : `That's ${formatINR(-left)} more than the advance.`}
      </p>
      <div className="flex flex-wrap justify-end gap-2">
        <SmallButton onClick={() => go(false)} busy={busy}>
          Save amount returned
        </SmallButton>
        <SmallButton tone="primary" onClick={() => go(true)} busy={busy} disabled={left !== 0 || adv.open_bills > 0}>
          Settle advance
        </SmallButton>
      </div>
    </Modal>
  );
}
