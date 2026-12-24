"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import type { AdvanceRow } from "@/app/actions/finance-advances";
import type { BillRow } from "@/app/actions/finance-bills";
import { Select, TextInput } from "@/components/admin/ui";
import { EmptyState, Money, RowLink, StatusBadge, Table, Td, When } from "@/components/finance/ui";
import { APPROVAL_STATUS, advanceRef, billRef } from "@/lib/finance";

function NewButton({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className="inline-flex items-center gap-1.5 self-start rounded-full bg-ignite-primary px-4 py-2 font-ui text-[13px] font-bold text-ignite-on-primary hover:bg-ignite-primary-hover">
      <Plus className="h-4 w-4" /> {label}
    </Link>
  );
}

function Filters({ q, setQ, status, setStatus }: { q: string; setQ: (v: string) => void; status: string; setStatus: (v: string) => void }) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row">
      <TextInput placeholder="Search by reference, name or purpose" value={q} onChange={(e) => setQ(e.target.value)} className="py-2.5 text-[14px]" />
      <Select value={status} onChange={(e) => setStatus(e.target.value)} className="py-2.5 text-[14px] sm:w-[220px]" aria-label="Approval status">
        <option value="">Any status</option>
        <option value="open">Needs action</option>
        {Object.entries(APPROVAL_STATUS).map(([k, m]) => (
          <option key={k} value={k}>
            {m.label}
          </option>
        ))}
      </Select>
    </div>
  );
}

export function AdvanceList({ advances, all, canCreate }: { advances: AdvanceRow[]; all: boolean; canCreate: boolean }) {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return advances.filter(
      (x) =>
        (!status ||
          (status === "open"
            ? ["submitted", "under_review"].includes(x.approval_status) || (x.approval_status === "approved" && (x.totals.open_entries > 0 || x.lifecycle_status !== "closed"))
            : x.approval_status === status)) &&
        (!s || `${advanceRef(x.ref_no)} ${x.requester_name} ${x.beneficiary_name} ${x.purpose} ${x.category_name}`.toLowerCase().includes(s)),
    );
  }, [advances, q, status]);
  return (
    <div className="flex flex-col gap-3">
      {canCreate && <NewButton href="/dashboard/finance/advances/new" label="Request a cash advance" />}
      <Filters q={q} setQ={setQ} status={status} setStatus={setStatus} />
      <Table
        head={["Ref", ...(all ? ["Requester"] : []), "Purpose", "Approved / asked", "Disbursed", "Outstanding", "Approval", "Payment", "Status", "Submitted"]}
        empty={!rows.length && <EmptyState>{advances.length ? "Nothing matches." : "No cash advances yet."}</EmptyState>}
      >
        {rows.map((x) => (
          <tr key={x.id}>
            <Td>
              <RowLink href={`/dashboard/finance/advances/${x.id}`}>{advanceRef(x.ref_no)}</RowLink>
            </Td>
            {all && <Td>{x.requester_name}</Td>}
            <Td className="max-w-[260px]">
              <span className="line-clamp-2">{x.purpose}</span>
              <span className="text-[12px] text-ignite-muted">{x.category_name}</span>
            </Td>
            <Td right>
              <Money paise={x.approved_paise ?? x.requested_paise} />
            </Td>
            <Td right>
              <Money paise={x.totals.disbursed_paise} />
            </Td>
            <Td right>{x.approval_status === "approved" ? <Money paise={x.totals.outstanding_paise} /> : "—"}</Td>
            <Td>
              <StatusBadge set="approval" status={x.approval_status} />
            </Td>
            <Td>{x.approval_status === "approved" && <StatusBadge set="payment" status={x.payment_status} />}</Td>
            <Td>
              {x.approval_status === "approved" && <StatusBadge set="lifecycle" status={x.lifecycle_status} />}
              {x.totals.open_entries > 0 && <div className="text-[12px] text-ignite-warn">{x.totals.open_entries} bill(s) to verify</div>}
            </Td>
            <Td>
              <When value={x.submitted_at ?? x.created_at} />
            </Td>
          </tr>
        ))}
      </Table>
    </div>
  );
}

export function BillList({ bills, all, canCreate }: { bills: BillRow[]; all: boolean; canCreate: boolean }) {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return bills.filter(
      (x) =>
        (!status ||
          (status === "open"
            ? ["submitted", "under_review"].includes(x.approval_status) || (x.approval_status === "approved" && x.payment_status !== "paid")
            : x.approval_status === status)) &&
        (!s || `${billRef(x.ref_no)} ${x.requester_name} ${x.vendor_name} ${x.invoice_no} ${x.purpose} ${x.category_name}`.toLowerCase().includes(s)),
    );
  }, [bills, q, status]);
  return (
    <div className="flex flex-col gap-3">
      {canCreate && <NewButton href="/dashboard/finance/bills/new" label="Raise a vendor bill" />}
      <Filters q={q} setQ={setQ} status={status} setStatus={setStatus} />
      <Table
        head={["Ref", ...(all ? ["Requester"] : []), "Vendor", "Invoice", "Gross", "Net payable", "Paid", "Approval", "Payment", "Due"]}
        empty={!rows.length && <EmptyState>{bills.length ? "Nothing matches." : "No vendor bills yet."}</EmptyState>}
      >
        {rows.map((x) => (
          <tr key={x.id}>
            <Td>
              <RowLink href={`/dashboard/finance/bills/${x.id}`}>{billRef(x.ref_no)}</RowLink>
              {x.possible_duplicate && <div className="text-[11px] font-semibold text-ignite-danger">possible duplicate</div>}
            </Td>
            {all && <Td>{x.requester_name}</Td>}
            <Td className="max-w-[220px]">
              <span className="line-clamp-2">{x.vendor_name}</span>
              <span className="text-[12px] text-ignite-muted">{x.category_name}</span>
            </Td>
            <Td>
              {x.invoice_no}
              <div className="text-[12px] text-ignite-muted">
                <When value={x.invoice_date} />
              </div>
            </Td>
            <Td right>
              <Money paise={x.gross_paise} />
            </Td>
            <Td right>
              <Money paise={x.net_paise} />
            </Td>
            <Td right>
              <Money paise={x.paid_paise} />
            </Td>
            <Td>
              <StatusBadge set="approval" status={x.approval_status} />
            </Td>
            <Td>{x.approval_status === "approved" && <StatusBadge set="payment" status={x.payment_status} />}</Td>
            <Td>{x.due_date ? <When value={x.due_date} /> : "—"}</Td>
          </tr>
        ))}
      </Table>
    </div>
  );
}
