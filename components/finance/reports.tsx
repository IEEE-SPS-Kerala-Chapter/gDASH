"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { FileSpreadsheet, FileText } from "lucide-react";
import { getReport, type ReportResult } from "@/app/actions/finance-reports";
import { Field, Select, Spinner, TextInput } from "@/components/admin/ui";
import { EmptyState, Notice, Section, SmallButton, Table, Td } from "@/components/finance/ui";
import { REPORT_TITLES, type ReportKey } from "@/lib/finance-report-keys";
import type { ExportInput } from "@/lib/finance-export";
import { cellText } from "@/lib/finance-cell";
import { formatDateTime, todayIst } from "@/lib/finance";

type Filters = { from: string; to: string; category: string; requester: string; beneficiary: string; vendor: string; status: string };
const EMPTY: Filters = { from: "", to: "", category: "", requester: "", beneficiary: "", vendor: "", status: "" };
const FILTER_FIELD: Record<Exclude<keyof Filters, "from" | "to">, "_category" | "_requester" | "_beneficiary" | "_vendor" | "_status"> = {
  category: "_category",
  requester: "_requester",
  beneficiary: "_beneficiary",
  vendor: "_vendor",
  status: "_status",
};
const humanise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, " ");

/** Finance → Reports: pick a report, filter it, export it to Excel or PDF. */
export function ReportsView({ keys, requesterOnly }: { keys: ReportKey[]; requesterOnly: boolean }) {
  const [key, setKey] = useState<ReportKey>(keys[0]);
  const [report, setReport] = useState<ReportResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [f, setF] = useState<Filters>(EMPTY);

  async function run(k: ReportKey) {
    setKey(k);
    setLoading(true);
    setF(EMPTY);
    const res = await getReport(k);
    setLoading(false);
    if (!res.success) {
      setReport(null);
      return toast.error(res.error);
    }
    setReport(res);
  }

  const options = useMemo(() => {
    const out: Partial<Record<keyof typeof FILTER_FIELD, string[]>> = {};
    if (!report) return out;
    for (const [k, field] of Object.entries(FILTER_FIELD) as [keyof typeof FILTER_FIELD, string][]) {
      out[k] = [...new Set(report.rows.map((r) => r[field]).filter((v): v is string => typeof v === "string" && v !== ""))].sort();
    }
    return out;
  }, [report]);

  const rows = useMemo(() => {
    if (!report) return [];
    return report.rows.filter((r) => {
      const d = typeof r._date === "string" ? r._date.slice(0, 10) : null;
      if (f.from && (!d || d < f.from)) return false;
      if (f.to && (!d || d > f.to)) return false;
      for (const [k, field] of Object.entries(FILTER_FIELD) as [keyof typeof FILTER_FIELD, string][]) {
        if (f[k] && r[field] !== f[k]) return false;
      }
      return true;
    });
  }, [report, f]);

  const totals = useMemo(() => {
    if (!report) return undefined;
    const t: Record<string, number> = {};
    for (const c of report.columns) if (c.type === "money" || (c.type === "number" && c.key !== "version")) t[c.key] = rows.reduce((a, r) => a + Number(r[c.key] ?? 0), 0);
    return Object.keys(t).length ? t : undefined;
  }, [report, rows]);

  const appliedFilters = useMemo(() => {
    const out: string[] = [];
    if (f.from || f.to) out.push(`Date ${f.from || "…"} to ${f.to || "…"}`);
    for (const k of Object.keys(FILTER_FIELD) as (keyof typeof FILTER_FIELD)[]) if (f[k]) out.push(`${humanise(k)}: ${k === "status" ? humanise(f[k]) : f[k]}`);
    if (requesterOnly) out.push("Your own records");
    return out;
  }, [f, requesterOnly]);

  function exportInput(): ExportInput | null {
    if (!report) return null;
    return { title: report.title, eventName: report.eventName, generatedAt: new Date().toISOString(), filters: appliedFilters, columns: report.columns, rows, totals };
  }
  const fileName = (ext: string) => `gignite-${key.replace(/_/g, "-")}-${todayIst()}.${ext}`;

  return (
    <div className="flex flex-col gap-4">
      <Section title="Report">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <Field label="Choose a report">
            <Select value={key} onChange={(e) => setKey(e.target.value as ReportKey)}>
              {keys.map((k) => (
                <option key={k} value={k}>
                  {REPORT_TITLES[k]}
                </option>
              ))}
            </Select>
          </Field>
          <div className="pb-1">
            <SmallButton tone="primary" busy={loading} onClick={() => run(key)}>
              Run report
            </SmallButton>
          </div>
        </div>
        {requesterOnly && <Notice>Reports show only your own requests.</Notice>}
      </Section>

      {loading && (
        <div className="flex justify-center py-8">
          <Spinner />
        </div>
      )}

      {report && !loading && (
        <Section
          title={report.title}
          actions={
            <>
              <SmallButton
                onClick={async () => {
                  const inp = exportInput();
                  if (!inp) return;
                  const { buildXlsx, downloadBytes } = await import("@/lib/finance-export");
                  downloadBytes(buildXlsx(inp), fileName("xlsx"), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
                }}
              >
                <FileSpreadsheet className="h-3.5 w-3.5" /> Excel
              </SmallButton>
              <SmallButton
                onClick={async () => {
                  const inp = exportInput();
                  if (!inp) return;
                  const { buildPdf, downloadBytes } = await import("@/lib/finance-export");
                  downloadBytes(await buildPdf(inp), fileName("pdf"), "application/pdf");
                }}
              >
                <FileText className="h-3.5 w-3.5" /> PDF
              </SmallButton>
            </>
          }
        >
          <p className="m-0 font-ui text-[12px] text-ignite-muted">
            {report.eventName} · generated {formatDateTime(report.generatedAt)} · {rows.length} of {report.rows.length} rows
            {appliedFilters.length ? ` · ${appliedFilters.join("; ")}` : ""}
          </p>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4 lg:grid-cols-7">
            {report.filters.includes("date") && (
              <>
                <Field label="From">
                  <TextInput type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} className="py-2 text-[13px]" />
                </Field>
                <Field label="To">
                  <TextInput type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} className="py-2 text-[13px]" />
                </Field>
              </>
            )}
            {(Object.keys(FILTER_FIELD) as (keyof typeof FILTER_FIELD)[])
              .filter((k) => report.filters.includes(k) && (options[k]?.length ?? 0) > 1)
              .map((k) => (
                <Field key={k} label={humanise(k)}>
                  <Select value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} className="py-2 text-[13px]">
                    <option value="">All</option>
                    {options[k]!.map((o) => (
                      <option key={o} value={o}>
                        {k === "status" ? humanise(o) : o}
                      </option>
                    ))}
                  </Select>
                </Field>
              ))}
          </div>
          <Table head={report.columns.map((c) => c.label)} empty={!rows.length && <EmptyState>No records.</EmptyState>}>
            {rows.map((r, i) => (
              <tr key={i}>
                {report.columns.map((c) => (
                  <Td key={c.key} right={["money", "number", "percent"].includes(c.type)} className={c.type === "text" ? "max-w-[280px]" : "whitespace-nowrap"}>
                    {cellText(c, r[c.key])}
                  </Td>
                ))}
              </tr>
            ))}
            {totals && rows.length > 0 && (
              <tr className="font-bold">
                {report.columns.map((c, i) => (
                  <Td key={c.key} right={c.key in totals} className="font-bold">
                    {i === 0 ? "Total" : c.key in totals ? cellText(c, totals[c.key]) : ""}
                  </Td>
                ))}
              </tr>
            )}
          </Table>
          <p className="m-0 font-ui text-[12px] text-ignite-muted">Amounts in ₹. Bank account numbers never appear in reports.</p>
        </Section>
      )}
    </div>
  );
}
