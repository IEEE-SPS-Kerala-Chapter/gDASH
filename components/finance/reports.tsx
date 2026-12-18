"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Zip, ZipPassThrough } from "fflate";
import { FileArchive, FileSpreadsheet, Scale } from "lucide-react";
import { getLedger, getReceiptBundle } from "@/app/actions/finance";
import { Panel } from "@/components/admin/ui";
import { SmallButton } from "@/components/finance/ui";
import { csvField } from "@/lib/csv";
import { downloadCsv } from "@/lib/csv-download";
import { EXPENSE_STATUS, PAYMENT_MODE_LABELS, expenseRef, todayIst } from "@/lib/finance";

const rupees = (paise: number | null | undefined) => (paise === null || paise === undefined ? "" : (paise / 100).toFixed(2));
const row = (cells: (string | number | null | undefined)[]) => cells.map((c) => csvField(c === null || c === undefined ? "" : String(c))).join(",");

/**
 * Finance → Reports. Exports for the treasurer's Google Doc, the funders'
 * utilisation statement and the auditors: built in the browser from the
 * same data as the screens.
 */
export function ReportsView() {
  const [busy, setBusy] = useState<null | "ledger" | "budget" | "zip">(null);
  const [progress, setProgress] = useState<string | null>(null);

  async function ledger() {
    setBusy("ledger");
    const res = await getLedger();
    setBusy(null);
    if (!res.success) return toast.error(res.error);
    const lines = [
      row(["Ref", "Status", "Submitted on", "Submitted by", "Category", "Budget line", "What for", "Vendor", "Bill no", "Bill date", "Estimate (₹)", "Bill total (₹)", "GST (₹)", "Who pays", "Paid by mode", "Payment ref", "Paid on", "Files", "Over budget", "Notes"]),
      ...res.expenses
        .slice()
        .sort((a, b) => a.ref_no - b.ref_no)
        .map((e) =>
          row([
            expenseRef(e.ref_no),
            EXPENSE_STATUS[e.status].label,
            e.created_at.slice(0, 10),
            e.submitted_by_name,
            e.category_name,
            e.line_label,
            e.title,
            e.vendor_name,
            e.bill_no,
            e.bill_date,
            rupees(e.estimate_paise),
            rupees(e.amount_paise),
            rupees(e.gst_paise),
            e.paid_by === "self" ? "Reimburse submitter" : e.paid_by === "advance" ? "Cash advance" : "Organisation",
            e.payment_mode ? PAYMENT_MODE_LABELS[e.payment_mode] ?? e.payment_mode : "",
            e.payment_ref,
            e.paid_on,
            e.file_count,
            e.over_budget ? "Yes" : "",
            e.notes,
          ]),
        ),
    ];
    downloadCsv(lines.join("\n"), `gignite-finance-ledger-${todayIst()}.csv`);
  }

  async function budget() {
    setBusy("budget");
    const res = await getLedger();
    setBusy(null);
    if (!res.success) return toast.error(res.error);
    const out = [row(["Category", "Section", "Line", "Approved (₹)", "Moved in (₹)", "Moved out (₹)", "Budget now (₹)", "Committed (₹)", "Spent (₹)", "Paid (₹)", "Left (₹)", "Used %"])];
    const cats = [...new Set(res.lines.map((l) => l.category_name))];
    const tot = { a: 0, b: 0, c: 0, s: 0, p: 0, r: 0 };
    for (const cat of cats) {
      const ls = res.lines.filter((l) => l.category_name === cat);
      for (const l of ls) {
        out.push(
          row([
            cat,
            l.section,
            l.description,
            rupees(l.approved_paise),
            rupees(l.realloc_in_paise),
            rupees(l.realloc_out_paise),
            rupees(l.budget_paise),
            rupees(l.committed_paise),
            rupees(l.spent_paise),
            rupees(l.paid_paise),
            rupees(l.remaining_paise),
            l.budget_paise ? Math.round(((l.spent_paise + l.committed_paise) / l.budget_paise) * 100) : "",
          ]),
        );
      }
      const s = (k: "approved_paise" | "budget_paise" | "committed_paise" | "spent_paise" | "paid_paise" | "remaining_paise") => ls.reduce((a, l) => a + l[k], 0);
      out.push(row([`${cat} total`, "", "", rupees(s("approved_paise")), "", "", rupees(s("budget_paise")), rupees(s("committed_paise")), rupees(s("spent_paise")), rupees(s("paid_paise")), rupees(s("remaining_paise")), ""]));
      tot.a += s("approved_paise");
      tot.b += s("budget_paise");
      tot.c += s("committed_paise");
      tot.s += s("spent_paise");
      tot.p += s("paid_paise");
      tot.r += s("remaining_paise");
    }
    out.push(row(["TOTAL", "", "", rupees(tot.a), "", "", rupees(tot.b), rupees(tot.c), rupees(tot.s), rupees(tot.p), rupees(tot.r), tot.b ? Math.round(((tot.s + tot.c) / tot.b) * 100) : ""]));
    const moves = res.reallocations.filter((r) => r.status === "approved");
    if (moves.length) {
      const label = (id: string) => {
        const l = res.lines.find((x) => x.id === id);
        return l ? `${l.category_name} · ${l.description}` : id;
      };
      out.push("", row(["Approved reallocations"]), row(["Date", "From", "To", "Amount (₹)", "Reason", "Approved by"]));
      for (const r of moves) out.push(row([r.decided_at?.slice(0, 10), label(r.from_line_id), label(r.to_line_id), rupees(r.amount_paise), r.reason, r.decided_by_name]));
    }
    downloadCsv(out.join("\n"), `gignite-budget-vs-actual-${todayIst()}.csv`);
  }

  async function receipts() {
    setBusy("zip");
    setProgress("Preparing…");
    const res = await getReceiptBundle();
    if (!res.success) {
      setBusy(null);
      setProgress(null);
      return toast.error(res.error);
    }
    if (!res.files.length) {
      setBusy(null);
      setProgress(null);
      return toast.info("No documents uploaded yet.");
    }
    const chunks: Uint8Array[] = [];
    const finished = new Promise<void>((resolve, reject) => {
      const zip = new Zip((err, chunk, final) => {
        if (err) return reject(err);
        chunks.push(chunk);
        if (final) resolve();
      });
      (async () => {
        const failed: string[] = [];
        for (let i = 0; i < res.files.length; i++) {
          const f = res.files[i];
          setProgress(`Adding ${i + 1} of ${res.files.length}…`);
          try {
            const r = await fetch(f.url);
            if (!r.ok) throw new Error(String(r.status));
            const entry = new ZipPassThrough(f.zipPath);
            zip.add(entry);
            entry.push(new Uint8Array(await r.arrayBuffer()), true);
          } catch {
            failed.push(f.zipPath);
          }
        }
        if (failed.length) {
          const note = new ZipPassThrough("_files-not-included.txt");
          zip.add(note);
          note.push(new TextEncoder().encode(`These files could not be downloaded:\n${failed.join("\n")}\n`), true);
          toast.error(`${failed.length} file${failed.length === 1 ? "" : "s"} couldn't be added. See _files-not-included.txt.`);
        }
        zip.end();
      })().catch(reject);
    });
    try {
      await finished;
      const url = URL.createObjectURL(new Blob(chunks as BlobPart[], { type: "application/zip" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `gignite-finance-documents-${todayIst()}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success(`Zip saved: ${res.files.length} documents.`);
    } catch {
      toast.error("Could not build the zip. Try again.");
    } finally {
      setBusy(null);
      setProgress(null);
    }
  }

  const cards = [
    {
      key: "ledger" as const,
      icon: FileSpreadsheet,
      title: "Ledger (CSV)",
      body: "Every request and bill: amounts, GST, vendor, who paid, payment reference and status. Paste it into the treasurer's Google Doc or Sheet.",
      action: ledger,
      label: "Download ledger",
    },
    {
      key: "budget" as const,
      icon: Scale,
      title: "Budget vs actual (CSV)",
      body: "Each approved line: approved, moved by reallocation, committed, spent, paid and left, with category totals. Use it for the utilisation statement to Gadgeon and IEEE SPS KC.",
      action: budget,
      label: "Download budget vs actual",
    },
    {
      key: "zip" as const,
      icon: FileArchive,
      title: "All documents (ZIP)",
      body: "Every bill, payment proof, quote and acknowledgement, in folders by category and EXP number. Rejected and cancelled items are left out.",
      action: receipts,
      label: "Download documents",
    },
  ];

  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
      {cards.map((c) => (
        <Panel key={c.key} className="flex flex-col gap-3 p-5">
          <c.icon className="h-6 w-6 text-ignite-ink" />
          <h2 className="m-0 font-display text-[17px] font-bold text-ignite-ink">{c.title}</h2>
          <p className="m-0 flex-1 font-ui text-[14px] leading-[1.5] text-ignite-muted">{c.body}</p>
          {busy === c.key && progress && <p className="m-0 font-ui text-[13px] text-ignite-ink-soft">{progress}</p>}
          <SmallButton tone="primary" busy={busy === c.key} disabled={busy !== null && busy !== c.key} onClick={c.action}>
            {c.label}
          </SmallButton>
        </Panel>
      ))}
    </div>
  );
}
