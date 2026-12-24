"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { saveAdvance, type AdvanceInput } from "@/app/actions/finance-advances";
import type { LineOption } from "@/app/actions/finance";
import { Field, Panel, PrimaryButton, SecondaryButton, Select, TextArea, TextInput } from "@/components/admin/ui";
import { MoneyInput, Notice } from "@/components/finance/ui";
import { FilePicker, uploadFinanceFile } from "@/components/finance/files";
import { CommitteeSelect, LineSelect } from "@/components/finance/pickers";
import { PAYMENT_METHODS, PAYMENT_METHOD_LABELS, type PaymentMethod } from "@/lib/finance";

type Initial = Partial<{
  committee_id: string | null;
  line_id: string;
  purpose: string;
  requested_paise: number;
  expected_expense_date: string | null;
  expected_settlement_date: string | null;
  beneficiary_is_requester: boolean;
  beneficiary_name: string;
  beneficiary_role: string | null;
  beneficiary_authorisation: string | null;
  payment_method: PaymentMethod;
  pay_account_holder: string | null;
  pay_account_number: string | null;
  pay_ifsc: string | null;
  pay_bank_name: string | null;
  pay_upi_id: string | null;
  pay_other: string | null;
  remarks: string | null;
  decision_note: string | null;
  approval_status: string;
}>;

/** Request (or correct) a cash advance (SRS §4.3). */
export function AdvanceForm({
  id,
  initial = {},
  lines,
  committees,
  requesterName,
}: {
  id: string | null;
  initial?: Initial;
  lines: LineOption[];
  committees: { id: string; name: string }[];
  requesterName: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<null | "draft" | "submit">(null);
  const [v, setV] = useState({
    committeeId: initial.committee_id ?? "",
    lineId: initial.line_id ?? "",
    purpose: initial.purpose ?? "",
    requestedPaise: initial.requested_paise ?? (null as number | null),
    expectedExpenseDate: initial.expected_expense_date ?? "",
    expectedSettlementDate: initial.expected_settlement_date ?? "",
    beneficiaryIsRequester: initial.beneficiary_is_requester ?? true,
    beneficiaryName: initial.beneficiary_name ?? requesterName,
    beneficiaryRole: initial.beneficiary_role ?? "",
    beneficiaryAuthorisation: initial.beneficiary_authorisation ?? "",
    paymentMethod: (initial.payment_method ?? "neft") as PaymentMethod,
    accountHolder: initial.pay_account_holder ?? "",
    accountNumber: initial.pay_account_number ?? "",
    ifsc: initial.pay_ifsc ?? "",
    bankName: initial.pay_bank_name ?? "",
    upiId: initial.pay_upi_id ?? "",
    otherDetails: initial.pay_other ?? "",
    remarks: initial.remarks ?? "",
  });
  const [docs, setDocs] = useState<File[]>([]);
  const set = <K extends keyof typeof v>(k: K, val: (typeof v)[K]) => setV((p) => ({ ...p, [k]: val }));
  const bank = ["neft", "rtgs", "imps"].includes(v.paymentMethod);

  async function save(submit: boolean) {
    if (!v.requestedPaise) return toast.error("Enter the amount you need.");
    setBusy(submit ? "submit" : "draft");
    const input: AdvanceInput = { ...v, requestedPaise: v.requestedPaise, beneficiaryName: v.beneficiaryIsRequester ? requesterName : v.beneficiaryName };
    const res = await saveAdvance(id, input, submit);
    if (!res.success) {
      setBusy(null);
      return toast.error(res.error);
    }
    for (const f of docs) await uploadFinanceFile(f, "supporting", { target: "advance", targetId: res.id });
    setBusy(null);
    if (submit) {
      toast.success(
        res.openAdvances && res.openAdvances > 1
          ? `Submitted. Note: you now have ${res.openAdvances} advances open; the Budget Owner will see that.`
          : "Submitted to the Budget Owner.",
      );
    } else toast.success("Saved as a draft. Attach any supporting documents, then submit.");
    router.push(`/dashboard/finance/advances/${res.id}`);
    router.refresh();
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save(true);
      }}
      className="flex flex-col gap-4"
    >
      {initial.approval_status === "returned" && initial.decision_note && (
        <Notice tone="danger">
          <b>Returned for correction:</b> {initial.decision_note}
        </Notice>
      )}
      <Panel className="flex flex-col gap-4 p-5">
        <h2 className="m-0 font-display text-[17px] font-bold text-ignite-ink">What is it for?</h2>
        <Field label="Budget subcategory">
          <LineSelect lines={lines} value={v.lineId} onChange={(x) => set("lineId", x)} />
        </Field>
        <Field label="Committee (optional)">
          <CommitteeSelect committees={committees} value={v.committeeId} onChange={(x) => set("committeeId", x)} />
        </Field>
        <Field label="Purpose" hint="What the money will be spent on, and why.">
          <TextArea value={v.purpose} onChange={(e) => set("purpose", e.target.value)} rows={3} maxLength={500} required />
        </Field>
        <Field label="Amount needed">
          <MoneyInput value={v.requestedPaise} onChange={(p) => set("requestedPaise", p)} required />
        </Field>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Expected date of spending (optional)">
            <TextInput type="date" value={v.expectedExpenseDate} onChange={(e) => set("expectedExpenseDate", e.target.value)} />
          </Field>
          <Field label="Expected settlement date (optional)" hint="When you'll have submitted all bills and any refund.">
            <TextInput type="date" value={v.expectedSettlementDate} onChange={(e) => set("expectedSettlementDate", e.target.value)} />
          </Field>
        </div>
      </Panel>

      <Panel className="flex flex-col gap-4 p-5">
        <h2 className="m-0 font-display text-[17px] font-bold text-ignite-ink">Who receives the money?</h2>
        <label className="flex items-center gap-2.5 font-ui text-[14px] text-ignite-ink">
          <input type="checkbox" checked={v.beneficiaryIsRequester} onChange={(e) => set("beneficiaryIsRequester", e.target.checked)} className="h-4 w-4" />
          Pay me ({requesterName})
        </label>
        {!v.beneficiaryIsRequester && (
          <>
            <Notice tone="warn">Paying someone else? Say who they are and who authorised paying them. You remain responsible for accounting for the advance.</Notice>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Beneficiary's name">
                <TextInput value={v.beneficiaryName} onChange={(e) => set("beneficiaryName", e.target.value)} maxLength={120} required />
              </Field>
              <Field label="Their role or relation">
                <TextInput value={v.beneficiaryRole} onChange={(e) => set("beneficiaryRole", e.target.value)} maxLength={120} required />
              </Field>
            </div>
            <Field label="Authorisation" hint="Who approved paying this person, and how (e.g. 'Convenor, by email on 2 Jan').">
              <TextInput value={v.beneficiaryAuthorisation} onChange={(e) => set("beneficiaryAuthorisation", e.target.value)} maxLength={300} required />
            </Field>
          </>
        )}
        <Field label="Payment method">
          <Select value={v.paymentMethod} onChange={(e) => set("paymentMethod", e.target.value as PaymentMethod)}>
            {PAYMENT_METHODS.map((m) => (
              <option key={m} value={m}>
                {PAYMENT_METHOD_LABELS[m]}
              </option>
            ))}
          </Select>
        </Field>
        {bank && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Account holder's name">
              <TextInput value={v.accountHolder} onChange={(e) => set("accountHolder", e.target.value)} maxLength={120} required />
            </Field>
            <Field label="Account number">
              <TextInput inputMode="numeric" value={v.accountNumber} onChange={(e) => set("accountNumber", e.target.value.replace(/\s/g, ""))} pattern="[0-9]{6,18}" title="6 to 18 digits" required />
            </Field>
            <Field label="IFSC">
              <TextInput value={v.ifsc} onChange={(e) => set("ifsc", e.target.value.toUpperCase().trim())} pattern="[A-Z]{4}0[A-Z0-9]{6}" title="Like SBIN0001234" required />
            </Field>
            <Field label="Bank (optional)">
              <TextInput value={v.bankName} onChange={(e) => set("bankName", e.target.value)} maxLength={100} />
            </Field>
          </div>
        )}
        {v.paymentMethod === "upi" && (
          <Field label="UPI ID">
            <TextInput value={v.upiId} onChange={(e) => set("upiId", e.target.value.trim())} placeholder="name@bank" required />
          </Field>
        )}
        {v.paymentMethod === "other" && (
          <Field label="Payment details">
            <TextArea value={v.otherDetails} onChange={(e) => set("otherDetails", e.target.value)} rows={2} maxLength={300} required />
          </Field>
        )}
        <Field label="Remarks (optional)">
          <TextArea value={v.remarks} onChange={(e) => set("remarks", e.target.value)} rows={2} maxLength={1000} />
        </Field>
      </Panel>

      <Panel className="flex flex-col gap-3 p-5">
        <h2 className="m-0 font-display text-[17px] font-bold text-ignite-ink">Supporting documents (optional)</h2>
        <p className="m-0 font-ui text-[13px] text-ignite-muted">
          Quotations, estimates or an approval email that back up the request. The bills you spend this money on are added later, on the advance&apos;s page, once it has been
          approved and paid to you.
        </p>
        <FilePicker files={docs} onChange={setDocs} label="Attach documents" />
      </Panel>

      <div className="flex flex-col gap-2.5 sm:flex-row-reverse">
        <PrimaryButton type="submit" loading={busy === "submit"} disabled={Boolean(busy)} className="sm:w-auto">
          Submit for approval
        </PrimaryButton>
        <SecondaryButton type="button" onClick={() => save(false)} disabled={Boolean(busy)}>
          {busy === "draft" ? "Saving…" : "Save draft"}
        </SecondaryButton>
      </div>
    </form>
  );
}
