"use client";

import { Fragment, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { approveBudget, changeBudget, deleteBudgetLine, saveBudgetLine, setCategoryCommittee, type BudgetData, type FinLine } from "@/app/actions/finance";
import { Field, Select, TextArea, TextInput } from "@/components/admin/ui";
import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import { BudgetRequestsSection } from "@/components/finance/budget-request";
import { BudgetBar, Modal, Money, MoneyInput, Notice, Section, SmallButton, Stat, Table, Td, When } from "@/components/finance/ui";
import { formatINR, formatINRShort, todayIst, usedPercent } from "@/lib/finance";

/** Finance → Budget (SRS §4.2 and §4.12): allocation, actual, commitment, available. */
export function BudgetView({ data }: { data: BudgetData }) {
  const router = useRouter();
  const sa = data.access.super_admin;
  const approved = Boolean(data.settings.budget_approved_at);
  const [committee, setCommittee] = useState("");
  const [editing, setEditing] = useState<Partial<FinLine> | null>(null);
  const [deleting, setDeleting] = useState<FinLine | null>(null);
  const [approving, setApproving] = useState(false);
  const [change, setChange] = useState<null | "revision" | "reallocation">(null);
  const [busy, setBusy] = useState(false);
  const refresh = () => router.refresh();

  const cats = useMemo(() => data.categories.filter((c) => !committee || c.committee_id === committee), [data.categories, committee]);
  const lines = data.lines.filter((l) => cats.some((c) => c.id === l.category_id));
  const tot = (k: keyof FinLine, ls = lines) => ls.reduce((a, l) => a + Number(l[k] ?? 0), 0);
  const label = (id: string | null) => {
    const l = data.lines.find((x) => x.id === id);
    if (!l) return "—";
    return `${data.categories.find((c) => c.id === l.category_id)?.name ?? ""} · ${l.description}`;
  };
  const committeeName = new Map(data.committees.map((c) => [c.id, c.name]));

  return (
    <div className="flex flex-col gap-4">
      {approved ? (
        <Notice tone="success">
          Budget approved <When value={data.settings.budget_approved_at} /> by {data.approvedByName ?? "—"}
          {data.settings.budget_approval_ref ? ` (ref: ${data.settings.budget_approval_ref})` : ""}. Changes now go through revisions or reallocations, each with a reason.
        </Notice>
      ) : (
        <Notice tone="warn">
          The budget is not approved yet{sa ? ": correct the subcategories below, then approve it." : "."} Requests open after approval.
        </Notice>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Approved" value={formatINRShort(tot("approved_paise"))} hint={formatINR(tot("approved_paise"))} />
        <Stat label="Current budget" value={formatINRShort(tot("budget_paise"))} hint={formatINR(tot("budget_paise"))} />
        <Stat label="Actual" value={formatINRShort(tot("actual_paise"))} hint={`${usedPercent(tot("actual_paise"), tot("budget_paise"))}% utilised`} />
        <Stat label="Committed" value={formatINRShort(tot("committed_paise"))} tone={tot("committed_paise") ? "warn" : undefined} />
        <Stat label="Available" value={formatINRShort(tot("available_paise"))} hint={formatINR(tot("available_paise"))} tone={tot("available_paise") < 0 ? "danger" : "success"} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {data.committees.length > 0 && data.categories.some((c) => c.committee_id) && (
          <Select value={committee} onChange={(e) => setCommittee(e.target.value)} className="w-auto py-2 text-[13px]" aria-label="Committee">
            <option value="">All committees</option>
            {data.committees
              .filter((c) => data.categories.some((x) => x.committee_id === c.id))
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
          </Select>
        )}
        {sa && !approved && (
          <>
            <SmallButton onClick={() => setEditing({ category_id: data.categories[0]?.id })}>
              <Plus className="h-3.5 w-3.5" /> Add subcategory
            </SmallButton>
            <SmallButton tone="primary" onClick={() => setApproving(true)}>
              Approve budget
            </SmallButton>
          </>
        )}
        {sa && approved && (
          <>
            <SmallButton onClick={() => setChange("reallocation")}>Reallocate</SmallButton>
            <SmallButton onClick={() => setChange("revision")}>Revise</SmallButton>
          </>
        )}
      </div>

      {(sa || data.access.owner_ok) && approved && (
        <BudgetRequestsSection requests={data.budgetRequests} lines={data.lines} categories={data.categories} isSuperAdmin={sa} />
      )}

      <Section title="By category and subcategory">
        <Table head={["Subcategory", "Approved", "Current", "Actual", "Committed", "Available", "Used", ...(sa && !approved ? [""] : [])]}>
          {cats.map((c) => {
            const ls = lines.filter((l) => l.category_id === c.id);
            if (!ls.length) return null;
            const b = tot("budget_paise", ls);
            return (
              <Fragment key={c.id}>
                <tr className="bg-ignite-lavender/40">
                  <Td className="font-bold">
                    {c.name}
                    {sa ? (
                      <Select
                        aria-label={`Committee for ${c.name}`}
                        value={c.committee_id ?? ""}
                        onChange={async (e) => {
                          const res = await setCategoryCommittee(c.id, e.target.value || null);
                          if (!res.success) toast.error(res.error);
                          else refresh();
                        }}
                        className="mt-1 w-auto py-1 text-[12px] font-normal"
                      >
                        <option value="">No committee lead</option>
                        {data.committees.map((m) => (
                          <option key={m.id} value={m.id}>
                            Lead view: {m.name}
                          </option>
                        ))}
                      </Select>
                    ) : (
                      c.committee_id && <div className="text-[12px] font-normal text-ignite-muted">{committeeName.get(c.committee_id)}</div>
                    )}
                  </Td>
                  <Td right className="font-bold">
                    <Money paise={tot("approved_paise", ls)} />
                  </Td>
                  <Td right className="font-bold">
                    <Money paise={b} />
                  </Td>
                  <Td right className="font-bold">
                    <Money paise={tot("actual_paise", ls)} />
                  </Td>
                  <Td right className="font-bold">
                    <Money paise={tot("committed_paise", ls)} />
                  </Td>
                  <Td right className="font-bold">
                    <Money paise={tot("available_paise", ls)} />
                  </Td>
                  <Td className="min-w-[90px]">
                    <BudgetBar budgetPaise={b} spentPaise={tot("actual_paise", ls)} committedPaise={tot("committed_paise", ls)} />
                  </Td>
                  {sa && !approved && <Td />}
                </tr>
                {ls.map((l) => (
                  <tr key={l.id}>
                    <Td className="pl-5">
                      {l.section && l.section !== c.name && <span className="text-ignite-muted">{l.section} · </span>}
                      {l.description}
                      {(l.revised_paise !== 0 || l.realloc_in_paise !== 0 || l.realloc_out_paise !== 0) && (
                        <div className="text-[11px] text-ignite-muted">
                          {l.revised_paise ? `revised ${formatINR(l.revised_paise)} ` : ""}
                          {l.realloc_in_paise ? `+${formatINR(l.realloc_in_paise)} in ` : ""}
                          {l.realloc_out_paise ? `−${formatINR(l.realloc_out_paise)} out` : ""}
                        </div>
                      )}
                    </Td>
                    <Td right>
                      <Money paise={l.approved_paise} />
                    </Td>
                    <Td right>
                      <Money paise={l.budget_paise} />
                    </Td>
                    <Td right>
                      <Money paise={l.actual_paise} />
                    </Td>
                    <Td right>
                      <Money paise={l.committed_paise} />
                    </Td>
                    <Td right className={l.available_paise < 0 ? "font-bold text-ignite-danger" : ""}>
                      <Money paise={l.available_paise} />
                    </Td>
                    <Td right className="text-ignite-muted">
                      {usedPercent(l.actual_paise, l.budget_paise)}%
                    </Td>
                    {sa && !approved && (
                      <Td>
                        <span className="flex gap-2">
                          <button type="button" aria-label="Edit" onClick={() => setEditing(l)} className="text-ignite-muted hover:text-ignite-ink">
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button type="button" aria-label="Delete" onClick={() => setDeleting(l)} className="text-ignite-muted hover:text-ignite-danger">
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </span>
                      </Td>
                    )}
                  </tr>
                ))}
              </Fragment>
            );
          })}
        </Table>
      </Section>

      {data.changes.length > 0 && (
        <Section title="Revisions and reallocations">
          <Table head={["Type", "From", "To", "Amount", "Reason", "Reference", "Effective", "By"]}>
            {data.changes.map((c) => (
              <tr key={c.id}>
                <Td>{c.kind === "revision" ? "Revision" : "Reallocation"}</Td>
                <Td>{c.from_line_id ? label(c.from_line_id) : "—"}</Td>
                <Td>{label(c.to_line_id)}</Td>
                <Td right>
                  <Money paise={c.amount_paise} />
                </Td>
                <Td className="max-w-[260px]">{c.reason}</Td>
                <Td>{c.approval_ref ?? "—"}</Td>
                <Td>
                  <When value={c.effective_date} />
                </Td>
                <Td>{c.created_by_name ?? "—"}</Td>
              </tr>
            ))}
          </Table>
        </Section>
      )}

      {editing && (
        <LineModal
          line={editing}
          categories={data.categories}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            refresh();
          }}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title={`Delete “${deleting.description}”?`}
          confirmLabel="Delete"
          busy={busy}
          onCancel={() => setDeleting(null)}
          onConfirm={async () => {
            setBusy(true);
            const res = await deleteBudgetLine(deleting.id);
            setBusy(false);
            if (!res.success) return toast.error(res.error);
            setDeleting(null);
            refresh();
          }}
        >
          {formatINR(deleting.approved_paise)} comes off the budget.
        </ConfirmDialog>
      )}
      {approving && (
        <ApproveModal
          total={tot("approved_paise", data.lines)}
          onClose={() => setApproving(false)}
          onDone={() => {
            setApproving(false);
            refresh();
          }}
        />
      )}
      {change && (
        <ChangeModal
          kind={change}
          data={data}
          onClose={() => setChange(null)}
          onDone={() => {
            setChange(null);
            refresh();
          }}
        />
      )}
    </div>
  );
}

function LineModal({
  line,
  categories,
  onClose,
  onSaved,
}: {
  line: Partial<FinLine>;
  categories: BudgetData["categories"];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [v, setV] = useState({
    categoryId: line.category_id ?? "",
    section: line.section ?? "",
    description: line.description ?? "",
    details: line.details ?? "",
    approvedPaise: line.approved_paise ?? (null as number | null),
  });
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={line.id ? "Edit subcategory" : "Add a subcategory"} onClose={onClose} busy={busy}>
      <Field label="Category">
        <Select value={v.categoryId} onChange={(e) => setV({ ...v, categoryId: e.target.value })}>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Section (optional)">
        <TextInput value={v.section} onChange={(e) => setV({ ...v, section: e.target.value })} maxLength={80} />
      </Field>
      <Field label="Subcategory">
        <TextInput value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} maxLength={120} />
      </Field>
      <Field label="Details (optional)">
        <TextArea value={v.details} onChange={(e) => setV({ ...v, details: e.target.value })} rows={2} maxLength={1000} />
      </Field>
      <Field label="Allocation">
        <MoneyInput value={v.approvedPaise} onChange={(p) => setV({ ...v, approvedPaise: p })} />
      </Field>
      <div className="flex justify-end gap-2">
        <SmallButton onClick={onClose} disabled={busy}>
          Cancel
        </SmallButton>
        <SmallButton
          tone="primary"
          busy={busy}
          onClick={async () => {
            setBusy(true);
            const res = await saveBudgetLine({ id: line.id ?? null, ...v, approvedPaise: v.approvedPaise ?? 0 });
            setBusy(false);
            if (!res.success) return toast.error(res.error);
            onSaved();
          }}
        >
          Save
        </SmallButton>
      </div>
    </Modal>
  );
}

function ApproveModal({ total, onClose, onDone }: { total: number; onClose: () => void; onDone: () => void }) {
  const [ref, setRef] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Modal title="Approve the budget" onClose={onClose} busy={busy}>
      <Notice tone="warn">
        Approving fixes the budget at <b>{formatINR(total)}</b>. After this, allocations change only through revisions and reallocations, each with a reason and an approval reference.
      </Notice>
      <Field label="Approval reference" hint="e.g. the approval email or minutes.">
        <TextInput value={ref} onChange={(e) => setRef(e.target.value)} maxLength={120} />
      </Field>
      <div className="flex justify-end gap-2">
        <SmallButton onClick={onClose} disabled={busy}>
          Cancel
        </SmallButton>
        <SmallButton
          tone="primary"
          busy={busy}
          disabled={ref.trim().length < 2}
          onClick={async () => {
            setBusy(true);
            const res = await approveBudget(ref);
            setBusy(false);
            if (!res.success) return toast.error(res.error);
            toast.success("Budget approved. Turn on submissions in Settings when you're ready.");
            onDone();
          }}
        >
          Approve budget
        </SmallButton>
      </div>
    </Modal>
  );
}

function ChangeModal({ kind, data, onClose, onDone }: { kind: "revision" | "reallocation"; data: BudgetData; onClose: () => void; onDone: () => void }) {
  const [v, setV] = useState({ fromLineId: "", toLineId: "", amountPaise: null as number | null, decrease: false, reason: "", effectiveDate: todayIst(), approvalRef: "" });
  const [busy, setBusy] = useState(false);
  const options = data.categories.map((c) => (
    <optgroup key={c.id} label={c.name}>
      {data.lines
        .filter((l) => l.category_id === c.id)
        .map((l) => (
          <option key={l.id} value={l.id}>
            {l.description} (available {formatINR(l.available_paise)})
          </option>
        ))}
    </optgroup>
  ));
  return (
    <Modal title={kind === "revision" ? "Revise a subcategory" : "Move money between subcategories"} onClose={onClose} busy={busy} wide>
      <Notice>
        {kind === "revision"
          ? "A revision raises or lowers one subcategory, so the total budget changes."
          : "A reallocation moves money from one subcategory to another; the total stays the same. Only the available amount can move."}
      </Notice>
      {kind === "reallocation" && (
        <Field label="From">
          <Select value={v.fromLineId} onChange={(e) => setV({ ...v, fromLineId: e.target.value })}>
            <option value="">Choose…</option>
            {options}
          </Select>
        </Field>
      )}
      <Field label={kind === "revision" ? "Subcategory" : "To"}>
        <Select value={v.toLineId} onChange={(e) => setV({ ...v, toLineId: e.target.value })}>
          <option value="">Choose…</option>
          {options}
        </Select>
      </Field>
      <Field label="Amount">
        <MoneyInput value={v.amountPaise} onChange={(p) => setV({ ...v, amountPaise: p })} />
      </Field>
      {kind === "revision" && (
        <label className="flex items-center gap-2.5 font-ui text-[14px]">
          <input type="checkbox" checked={v.decrease} onChange={(e) => setV({ ...v, decrease: e.target.checked })} className="h-4 w-4" />
          Reduce the allocation (instead of increasing it)
        </label>
      )}
      <Field label="Reason">
        <TextArea value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })} rows={2} maxLength={500} />
      </Field>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Effective from">
          <TextInput type="date" value={v.effectiveDate} onChange={(e) => setV({ ...v, effectiveDate: e.target.value })} />
        </Field>
        <Field label="Approval reference">
          <TextInput value={v.approvalRef} onChange={(e) => setV({ ...v, approvalRef: e.target.value })} maxLength={120} />
        </Field>
      </div>
      <div className="flex justify-end gap-2">
        <SmallButton onClick={onClose} disabled={busy}>
          Cancel
        </SmallButton>
        <SmallButton
          tone="primary"
          busy={busy}
          disabled={!v.amountPaise || !v.toLineId || (kind === "reallocation" && !v.fromLineId) || v.reason.trim().length < 5}
          onClick={async () => {
            setBusy(true);
            const res = await changeBudget({
              kind,
              fromLineId: kind === "reallocation" ? v.fromLineId : null,
              toLineId: v.toLineId,
              amountPaise: v.decrease ? -v.amountPaise! : v.amountPaise!,
              reason: v.reason,
              effectiveDate: v.effectiveDate,
              approvalRef: v.approvalRef,
            });
            setBusy(false);
            if (!res.success) return toast.error(res.error);
            toast.success(kind === "revision" ? "Budget revised." : "Money moved.");
            onDone();
          }}
        >
          Save
        </SmallButton>
      </div>
    </Modal>
  );
}
