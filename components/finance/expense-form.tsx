"use client";

import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Calculator, Camera, Paperclip, X } from "lucide-react";
import { saveExpense, type ExpenseRow, type PickLists } from "@/app/actions/finance";
import { Field, PrimaryButton, SecondaryButton, Select, TextArea, TextInput } from "@/components/admin/ui";
import { MoneyInput } from "@/components/finance/ui";
import { uploadFinanceFile } from "@/components/finance/files";
import { cn } from "@/lib/utils";
import {
  FINANCE_FILE_TYPES,
  PAID_BY_LABELS,
  calcAmount,
  formatINR,
  gstFromInclusive,
  rupeesToPaise,
  todayIst,
  type PaidBy,
} from "@/lib/finance";

export type AdvanceOption = { id: string; ref_no: number; purpose: string; balance_paise: number };

/**
 * New request / new bill, or editing one that isn't decided yet.
 *   request: "ask before buying", with an estimate.
 *   bill:    "I have a bill", with the actual amount; the bill can be
 *            attached right here and is uploaded once it's saved.
 */
export function ExpenseForm({
  initialMode = "request",
  existing,
  picks,
  advances,
  vendors = [],
  isFinance,
  onSaved,
  onCancel,
}: {
  initialMode?: "request" | "bill";
  existing?: ExpenseRow;
  picks: PickLists;
  advances: AdvanceOption[];
  vendors?: { id: string; name: string }[];
  isFinance: boolean;
  onSaved: (id: string) => void;
  onCancel?: () => void;
}) {
  const editing = Boolean(existing);
  const [mode, setMode] = useState<"request" | "bill">(existing ? (existing.amount_paise !== null ? "bill" : "request") : initialMode);
  const [title, setTitle] = useState(existing?.title ?? "");
  const [categoryId, setCategoryId] = useState(existing?.category_id ?? "");
  const [lineId, setLineId] = useState(existing?.line_id ?? "");
  const [vendorId, setVendorId] = useState(existing?.vendor_id ?? "");
  const [vendorName, setVendorName] = useState(existing?.vendor_name ?? "");
  const [estimate, setEstimate] = useState<number | null>(existing?.estimate_paise ?? null);
  const [amount, setAmount] = useState<number | null>(existing?.amount_paise ?? null);
  const [gst, setGst] = useState<number | null>(existing?.gst_paise ?? null);
  const [billNo, setBillNo] = useState(existing?.bill_no ?? "");
  const [billDate, setBillDate] = useState(existing?.bill_date ?? (existing ? "" : todayIst()));
  const [paidBy, setPaidBy] = useState<PaidBy>(existing?.paid_by ?? (isFinance ? "org" : "self"));
  const [advanceId, setAdvanceId] = useState(existing?.advance_id ?? advances[0]?.id ?? "");
  const [notes, setNotes] = useState(existing?.notes ?? "");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Calculator: quantity × unit rate (+ GST %).
  const [calcOpen, setCalcOpen] = useState(false);
  const [qty, setQty] = useState("");
  const [rate, setRate] = useState<number | null>(null);
  const [gstRate, setGstRate] = useState("");
  const calc = useMemo(() => {
    const q = Number(qty);
    const g = gstRate.trim() === "" ? 0 : Number(gstRate);
    if (!(q > 0) || rate === null || !(g >= 0 && g <= 28)) return null;
    return calcAmount({ quantity: q, unitRatePaise: rate, gstRate: g });
  }, [qty, rate, gstRate]);

  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);

  const lines = picks.lines.filter((l) => l.category_id === categoryId);
  const sections = [...new Set(lines.map((l) => l.section ?? ""))];

  function applyCalc() {
    if (!calc) return;
    if (mode === "request") setEstimate(calc.totalPaise);
    else {
      setAmount(calc.totalPaise);
      setGst(calc.gstPaise || null);
    }
    setCalcOpen(false);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!categoryId) return setError("Choose a budget category.");
    if (mode === "request" && !(estimate && estimate > 0)) return setError("Enter the estimated amount.");
    if (mode === "bill" && !(amount && amount > 0)) return setError("Enter the bill's total amount.");
    if (mode === "bill" && paidBy === "advance" && !advanceId) return setError("Choose the cash advance it was paid from.");
    if (mode === "bill" && !editing && !files.length && !isFinance) {
      return setError("Attach a photo or PDF of the bill.");
    }

    setBusy(true);
    const res = await saveExpense(existing?.id ?? null, {
      mode: editing ? undefined : mode,
      title,
      notes,
      category_id: categoryId,
      line_id: lineId || null,
      committee_id: existing?.committee_id ?? null,
      vendor_id: vendorId || null,
      vendor_name: vendorName,
      estimate_paise: mode === "request" ? estimate : existing?.estimate_paise ?? null,
      amount_paise: mode === "bill" ? amount : null,
      gst_paise: mode === "bill" ? gst : null,
      bill_no: mode === "bill" ? billNo : "",
      bill_date: mode === "bill" ? billDate : "",
      paid_by: paidBy,
      advance_id: paidBy === "advance" ? advanceId : null,
    });
    if (!res.success) {
      setBusy(false);
      setError(res.error);
      return;
    }
    for (const f of files) await uploadFinanceFile(f, "bill", { target: "expense", targetId: res.id });
    setBusy(false);
    toast.success(editing ? "Saved." : mode === "request" ? "Request sent to finance." : "Bill submitted to finance.");
    onSaved(res.id);
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-5">
      {!editing && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {(
            [
              ["request", "Ask before buying", "Get the spend approved first, then add the bill."],
              ["bill", "I have a bill", "Already bought it, or the vendor sent an invoice."],
            ] as const
          ).map(([m, label, hint]) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              aria-pressed={mode === m}
              className={cn(
                "flex flex-col gap-1 rounded-2xl border px-4 py-3 text-left transition-colors",
                mode === m ? "border-ignite-primary bg-ignite-lavender" : "border-ignite-edge/[0.12] hover:bg-ignite-lavender/50",
              )}
            >
              <span className="font-ui text-[15px] font-bold text-ignite-ink">{label}</span>
              <span className="font-ui text-[13px] leading-[1.4] text-ignite-muted">{hint}</span>
            </button>
          ))}
        </div>
      )}

      <Field label="What is it for?">
        <TextInput required minLength={3} maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Night snacks for volunteers" />
      </Field>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Budget category">
          <Select
            required
            value={categoryId}
            onChange={(e) => {
              setCategoryId(e.target.value);
              setLineId("");
            }}
          >
            <option value="">Choose…</option>
            {picks.categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Budget line" hint={isFinance ? "Needed before approval." : "Not sure? Leave it; finance will choose."}>
          <Select value={lineId} onChange={(e) => setLineId(e.target.value)} disabled={!categoryId}>
            <option value="">{isFinance ? "Choose…" : "Not sure"}</option>
            {sections.map((sec) => (
              <optgroup key={sec || "-"} label={sec || "Lines"}>
                {lines
                  .filter((l) => (l.section ?? "") === sec)
                  .map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.description}
                    </option>
                  ))}
              </optgroup>
            ))}
          </Select>
        </Field>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Vendor / shop">
          <TextInput maxLength={120} value={vendorName} onChange={(e) => setVendorName(e.target.value)} placeholder="e.g. Fresh Bakes, Angamaly" />
        </Field>
        {isFinance && vendors.length > 0 && (
          <Field label="From the vendor list" hint="Optional: links it to the vendor's record.">
            <Select
              value={vendorId}
              onChange={(e) => {
                setVendorId(e.target.value);
                const v = vendors.find((x) => x.id === e.target.value);
                if (v && !vendorName) setVendorName(v.name);
              }}
            >
              <option value="">None</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
      </div>

      {mode === "request" ? (
        <Field label="Estimated amount (with GST)">
          <MoneyInput value={estimate} onChange={setEstimate} required ariaLabel="Estimated amount" />
        </Field>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Bill total (with GST)">
              <MoneyInput value={amount} onChange={setAmount} required ariaLabel="Bill total" />
            </Field>
            <Field
              label="GST in the bill (optional)"
              trailing={
                amount ? (
                  <div className="flex flex-wrap gap-1.5">
                    {[5, 12, 18].map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => setGst(gstFromInclusive(amount, r))}
                        className="rounded-full border border-ignite-edge/[0.14] px-2.5 py-1 font-ui text-[12px] font-semibold text-ignite-ink-soft hover:bg-ignite-lavender"
                      >
                        {r}% incl.
                      </button>
                    ))}
                  </div>
                ) : null
              }
            >
              <MoneyInput value={gst} onChange={setGst} ariaLabel="GST amount" />
            </Field>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Bill / invoice number">
              <TextInput maxLength={60} value={billNo} onChange={(e) => setBillNo(e.target.value)} />
            </Field>
            <Field label="Bill date">
              <TextInput type="date" value={billDate} max={todayIst()} onChange={(e) => setBillDate(e.target.value)} />
            </Field>
          </div>
        </>
      )}

      <div className="flex flex-col gap-3 rounded-2xl bg-ignite-lavender/60 px-4 py-3">
        <button
          type="button"
          onClick={() => setCalcOpen((o) => !o)}
          className="flex items-center gap-2 self-start font-ui text-[14px] font-semibold text-ignite-ink"
          aria-expanded={calcOpen}
        >
          <Calculator className="h-4 w-4" /> Work it out: quantity × rate + GST
        </button>
        {calcOpen && (
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-3 gap-2">
              <Field label="Quantity">
                <TextInput inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} placeholder="210" />
              </Field>
              <Field label="Rate (each)">
                <MoneyInput value={rate} onChange={setRate} ariaLabel="Rate each" />
              </Field>
              <Field label="GST %">
                <TextInput inputMode="decimal" value={gstRate} onChange={(e) => setGstRate(e.target.value)} placeholder="0" />
              </Field>
            </div>
            {calc && (
              <div className="flex flex-wrap items-center justify-between gap-2 font-ui text-[14px] text-ignite-ink-soft">
                <span>
                  {formatINR(calc.basePaise)} + GST {formatINR(calc.gstPaise)} = <strong className="text-ignite-ink">{formatINR(calc.totalPaise)}</strong>
                </span>
                <button type="button" onClick={applyCalc} className="rounded-full bg-ignite-primary px-4 py-1.5 font-ui text-[13px] font-bold text-ignite-on-primary">
                  Use this amount
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {(mode === "bill" || editing) && (
        <Field label="Who pays?">
          <div className="flex flex-col gap-2">
            {(Object.keys(PAID_BY_LABELS) as PaidBy[])
              .filter((p) => p !== "advance" || advances.length > 0 || paidBy === "advance")
              .map((p) => (
                <label key={p} className="flex cursor-pointer items-center gap-2.5 font-ui text-[15px] text-ignite-ink">
                  <input type="radio" name="paid_by" value={p} checked={paidBy === p} onChange={() => setPaidBy(p)} className="h-4 w-4 accent-ignite-primary" />
                  {isFinance && p === "self" ? "The submitter paid (reimburse them)" : isFinance && p === "advance" ? "Paid from the submitter's cash advance" : PAID_BY_LABELS[p]}
                </label>
              ))}
            {paidBy === "advance" && (
              <Select value={advanceId} onChange={(e) => setAdvanceId(e.target.value)} aria-label="Cash advance">
                {advances.map((a) => (
                  <option key={a.id} value={a.id}>
                    ADV-{String(a.ref_no).padStart(3, "0")} · {a.purpose} · {formatINR(a.balance_paise)} left
                  </option>
                ))}
              </Select>
            )}
          </div>
        </Field>
      )}

      <Field label="Notes (optional)">
        <TextArea rows={2} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Anything finance should know" />
      </Field>

      {mode === "bill" && !editing && (
        <Field label="Bill / invoice" hint="A clear photo or PDF. You can add payment proof or quotes later too.">
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => cameraRef.current?.click()}
                className="inline-flex items-center gap-2 rounded-full bg-ignite-primary px-4 py-2.5 font-ui text-[14px] font-bold text-ignite-on-primary sm:hidden"
              >
                <Camera className="h-4 w-4" /> Take photo
              </button>
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="inline-flex items-center gap-2 rounded-full border border-ignite-edge/[0.16] px-4 py-2.5 font-ui text-[14px] font-semibold text-ignite-ink hover:bg-ignite-lavender"
              >
                <Paperclip className="h-4 w-4" /> Choose file
              </button>
            </div>
            {files.map((f, i) => (
              <div key={`${f.name}-${i}`} className="flex items-center gap-2 font-ui text-[14px] text-ignite-ink">
                <span className="truncate">{f.name}</span>
                <button type="button" aria-label={`Remove ${f.name}`} onClick={() => setFiles(files.filter((_, j) => j !== i))} className="text-ignite-muted hover:text-ignite-danger">
                  <X className="h-4 w-4" />
                </button>
              </div>
            ))}
            <input
              ref={fileRef}
              type="file"
              multiple
              accept={FINANCE_FILE_TYPES.join(",")}
              className="hidden"
              onChange={(e) => {
                setFiles([...files, ...Array.from(e.target.files ?? [])]);
                e.target.value = "";
              }}
            />
            <input
              ref={cameraRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => {
                setFiles([...files, ...Array.from(e.target.files ?? [])]);
                e.target.value = "";
              }}
            />
          </div>
        </Field>
      )}

      {error && (
        <p role="alert" className="m-0 rounded-xl bg-ignite-danger-pale px-3 py-2 font-ui text-[14px] font-semibold text-ignite-danger">
          {error}
        </p>
      )}

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        {onCancel && (
          <SecondaryButton type="button" onClick={onCancel} disabled={busy}>
            Cancel
          </SecondaryButton>
        )}
        <PrimaryButton type="submit" loading={busy} disabled={busy} className="sm:w-auto">
          {editing ? (existing?.status === "needs_changes" ? "Save and resubmit" : "Save changes") : mode === "request" ? "Send request" : "Submit bill"}
        </PrimaryButton>
      </div>
    </form>
  );
}

/** Rupees typed into a plain input → paise, for small forms. */
export function parseRupees(text: string): number | null {
  return text.trim() === "" ? null : rupeesToPaise(text);
}
