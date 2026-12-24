"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { saveBill, submitBill } from "@/app/actions/finance-bills";
import type { LineOption, VendorOption } from "@/app/actions/finance";
import { Field, Panel, PrimaryButton, SecondaryButton, Select, TextArea, TextInput } from "@/components/admin/ui";
import { FilePicker, uploadFinanceFile } from "@/components/finance/files";
import { CommitteeSelect, LineSelect, VendorSelect } from "@/components/finance/pickers";
import { MoneyInput, Notice } from "@/components/finance/ui";
import { billAmounts, formatINR, gstModeFor, gstSplit, todayIst } from "@/lib/finance";

type Initial = Partial<{
  committee_id: string | null;
  line_id: string;
  purpose: string;
  vendor_id: string;
  invoice_no: string;
  invoice_date: string;
  due_date: string | null;
  taxable_paise: number;
  cgst_paise: number;
  sgst_paise: number;
  igst_paise: number;
  other_charges_paise: number;
  tds_applicable: boolean;
  tds_paise: number;
  other_deductions_paise: number;
  deduction_note: string | null;
  remarks: string | null;
  approval_status: string;
  decision_note: string | null;
}>;

const RATES = [0, 5, 12, 18, 28];

/** Raise (or correct) a direct vendor bill (SRS §4.9). */
export function BillForm({
  id,
  initial = {},
  hasInvoice = false,
  lines,
  vendors,
  committees,
  homeState,
}: {
  id: string | null;
  initial?: Initial;
  hasInvoice?: boolean;
  lines: LineOption[];
  vendors: VendorOption[];
  committees: { id: string; name: string }[];
  homeState: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<null | "draft" | "submit">(null);
  const [v, setV] = useState({
    committeeId: initial.committee_id ?? "",
    lineId: initial.line_id ?? "",
    purpose: initial.purpose ?? "",
    vendorId: initial.vendor_id ?? "",
    invoiceNo: initial.invoice_no ?? "",
    invoiceDate: initial.invoice_date ?? todayIst(),
    dueDate: initial.due_date ?? "",
    taxablePaise: Number(initial.taxable_paise ?? 0) || (null as number | null),
    cgstPaise: Number(initial.cgst_paise ?? 0) as number | null,
    sgstPaise: Number(initial.sgst_paise ?? 0) as number | null,
    igstPaise: Number(initial.igst_paise ?? 0) as number | null,
    otherChargesPaise: Number(initial.other_charges_paise ?? 0) as number | null,
    tdsApplicable: initial.tds_applicable ?? false,
    tdsPaise: Number(initial.tds_paise ?? 0) as number | null,
    otherDeductionsPaise: Number(initial.other_deductions_paise ?? 0) as number | null,
    deductionNote: initial.deduction_note ?? "",
    remarks: initial.remarks ?? "",
  });
  const [rate, setRate] = useState<number | "manual">(initial.taxable_paise ? "manual" : 18);
  const [invoice, setInvoice] = useState<File | null>(null);
  const set = <K extends keyof typeof v>(k: K, val: (typeof v)[K]) => setV((p) => ({ ...p, [k]: val }));

  const vendor = vendors.find((x) => x.id === v.vendorId);
  const mode = gstModeFor(vendor, homeState);

  // Fill the tax amounts from the rate and the GST rule (editable after).
  useEffect(() => {
    if (rate === "manual") {
      // Keep what was typed, but only the taxes this vendor can charge.
      setV((p) => ({
        ...p,
        ...(mode !== "intra" ? { cgstPaise: 0, sgstPaise: 0 } : {}),
        ...(mode !== "inter" ? { igstPaise: 0 } : {}),
      }));
      return;
    }
    const s = gstSplit(v.taxablePaise ?? 0, rate, mode);
    setV((p) => ({ ...p, cgstPaise: s.cgst, sgstPaise: s.sgst, igstPaise: s.igst }));
  }, [rate, mode, v.taxablePaise]);

  const amounts = billAmounts({
    taxable: v.taxablePaise ?? 0,
    cgst: v.cgstPaise ?? 0,
    sgst: v.sgstPaise ?? 0,
    igst: v.igstPaise ?? 0,
    other: v.otherChargesPaise ?? 0,
    tds: v.tdsApplicable ? v.tdsPaise ?? 0 : 0,
    deductions: v.otherDeductionsPaise ?? 0,
  });

  async function save(submit: boolean) {
    if (!v.vendorId) return toast.error("Choose the vendor.");
    if (submit && !hasInvoice && !invoice) return toast.error("Attach the vendor's invoice.");
    setBusy(submit ? "submit" : "draft");
    const res = await saveBill(id, {
      ...v,
      taxablePaise: v.taxablePaise ?? 0,
      cgstPaise: v.cgstPaise ?? 0,
      sgstPaise: v.sgstPaise ?? 0,
      igstPaise: v.igstPaise ?? 0,
      otherChargesPaise: v.otherChargesPaise ?? 0,
      tdsPaise: v.tdsPaise ?? 0,
      otherDeductionsPaise: v.otherDeductionsPaise ?? 0,
    });
    if (!res.success) {
      setBusy(null);
      return toast.error(res.error);
    }
    if (invoice) await uploadFinanceFile(invoice, "invoice", { target: "bill", targetId: res.id });
    if (res.duplicate) toast.warning("A bill with this vendor and invoice number (or amount) already exists. The Budget Owner will check it.", { duration: 10000 });
    if (submit) {
      const sub = await submitBill(res.id);
      setBusy(null);
      if (!sub.success) {
        toast.error(`Saved as a draft, but not submitted: ${sub.error}`);
      } else toast.success("Submitted to the Budget Owner.");
    } else {
      setBusy(null);
      toast.success("Saved as a draft.");
    }
    router.push(`/dashboard/finance/bills/${res.id}`);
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
      {!vendors.length && <Notice tone="warn">No verified vendors yet. Ask the Budget Owner to add and verify the vendor first.</Notice>}
      <Panel className="flex flex-col gap-4 p-5">
        <h2 className="m-0 font-display text-[17px] font-bold text-ignite-ink">Vendor and purpose</h2>
        <Field label="Vendor" hint="Only verified vendors are listed. Bank details come from the vendor record.">
          <VendorSelect vendors={vendors} value={v.vendorId} onChange={(x) => set("vendorId", x)} />
        </Field>
        <Field label="Budget subcategory">
          <LineSelect lines={lines} value={v.lineId} onChange={(x) => set("lineId", x)} />
        </Field>
        <Field label="Committee (optional)">
          <CommitteeSelect committees={committees} value={v.committeeId} onChange={(x) => set("committeeId", x)} />
        </Field>
        <Field label="Purpose">
          <TextArea value={v.purpose} onChange={(e) => set("purpose", e.target.value)} rows={2} maxLength={500} required />
        </Field>
      </Panel>

      <Panel className="flex flex-col gap-3 p-5">
        <h2 className="m-0 font-display text-[17px] font-bold text-ignite-ink">Invoice copy {hasInvoice ? "" : <span className="font-ui text-[13px] font-semibold text-ignite-danger">(required to submit)</span>}</h2>
        <p className="m-0 font-ui text-[13px] text-ignite-muted">
          {hasInvoice ? "An invoice is already attached (see the bill page). Attach another only to replace or add to it." : "The vendor's invoice as a PDF or a clear photo, up to 15 MB. More documents can be added on the bill page after saving."}
        </p>
        <FilePicker files={invoice ? [invoice] : []} onChange={(fs) => setInvoice(fs[0] ?? null)} multiple={false} label="Attach invoice" />
      </Panel>

      <Panel className="flex flex-col gap-4 p-5">
        <h2 className="m-0 font-display text-[17px] font-bold text-ignite-ink">Invoice details</h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Field label="Invoice number">
            <TextInput value={v.invoiceNo} onChange={(e) => set("invoiceNo", e.target.value)} maxLength={60} required />
          </Field>
          <Field label="Invoice date">
            <TextInput type="date" value={v.invoiceDate} max={todayIst()} onChange={(e) => set("invoiceDate", e.target.value)} required />
          </Field>
          <Field label="Due date (optional)">
            <TextInput type="date" value={v.dueDate} onChange={(e) => set("dueDate", e.target.value)} />
          </Field>
        </div>
        <Field label="Taxable amount">
          <MoneyInput value={v.taxablePaise} onChange={(p) => set("taxablePaise", p)} />
        </Field>
        <Notice>
          {vendor
            ? mode === "none"
              ? `${vendor.legal_name} is not registered for GST: no GST on this bill.`
              : mode === "intra"
                ? `${vendor.legal_name} is in ${vendor.state}, the same state as g-IGNITE (${homeState}): CGST + SGST.`
                : `${vendor.legal_name} is in ${vendor.state ?? "another state"}: IGST.`
            : `Choose the vendor: CGST + SGST for vendors in ${homeState}, IGST for other states.`}
        </Notice>
        {mode !== "none" && (
          <Field label="GST rate">
            <Select value={String(rate)} onChange={(e) => setRate(e.target.value === "manual" ? "manual" : Number(e.target.value))}>
              {RATES.map((r) => (
                <option key={r} value={r}>
                  {r}%
                </option>
              ))}
              <option value="manual">Enter amounts myself</option>
            </Select>
          </Field>
        )}
        {mode === "intra" && (
          <div className="grid grid-cols-2 gap-4">
            <Field label="CGST">
              <MoneyInput value={v.cgstPaise} onChange={(p) => (setRate("manual"), set("cgstPaise", p))} />
            </Field>
            <Field label="SGST">
              <MoneyInput value={v.sgstPaise} onChange={(p) => (setRate("manual"), set("sgstPaise", p))} />
            </Field>
          </div>
        )}
        {mode === "inter" && (
          <Field label="IGST">
            <MoneyInput value={v.igstPaise} onChange={(p) => (setRate("manual"), set("igstPaise", p))} />
          </Field>
        )}
        <Field label="Other charges (optional)">
          <MoneyInput value={v.otherChargesPaise} onChange={(p) => set("otherChargesPaise", p)} />
        </Field>
        <label className="flex items-center gap-2.5 font-ui text-[14px] text-ignite-ink">
          <input type="checkbox" checked={v.tdsApplicable} onChange={(e) => set("tdsApplicable", e.target.checked)} className="h-4 w-4" />
          TDS is deducted
        </label>
        {v.tdsApplicable && (
          <Field label="TDS amount">
            <MoneyInput value={v.tdsPaise} onChange={(p) => set("tdsPaise", p)} />
          </Field>
        )}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Other deductions (optional)">
            <MoneyInput value={v.otherDeductionsPaise} onChange={(p) => set("otherDeductionsPaise", p)} />
          </Field>
          <Field label="Deduction note (optional)">
            <TextInput value={v.deductionNote} onChange={(e) => set("deductionNote", e.target.value)} maxLength={300} />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3 rounded-2xl bg-ignite-lavender/50 p-4 font-ui text-[14px]">
          <span className="text-ignite-muted">Gross invoice</span>
          <span className="text-right font-bold tabular-nums">{formatINR(amounts.gross)}</span>
          <span className="text-ignite-muted">Net payable to vendor</span>
          <span className="text-right font-bold tabular-nums">{formatINR(amounts.net)}</span>
        </div>
        <p className="m-0 font-ui text-[12px] text-ignite-muted">The gross amount is charged against the budget; the vendor is paid the net.</p>
        <Field label="Remarks (optional)">
          <TextArea value={v.remarks} onChange={(e) => set("remarks", e.target.value)} rows={2} maxLength={1000} />
        </Field>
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
