"use client";

import { useState, type ReactNode } from "react";
import type { HistoryRow } from "@/app/actions/finance";
import { Field, TextArea } from "@/components/admin/ui";
import { Modal, SmallButton, When } from "@/components/finance/ui";
import { auditLabel, formatINR } from "@/lib/finance";

/** Ask for a note (a reason, remarks) before an action. */
export function NoteModal({
  title,
  label = "Note",
  hint,
  required = true,
  confirmLabel,
  tone = "primary",
  children,
  onSubmit,
  onClose,
}: {
  title: string;
  label?: string;
  hint?: ReactNode;
  required?: boolean;
  confirmLabel: string;
  tone?: "primary" | "danger" | "success";
  children?: ReactNode;
  onSubmit: (note: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={title} onClose={onClose} busy={busy}>
      {children}
      <Field label={required ? label : `${label} (optional)`} hint={hint}>
        <TextArea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={1000} autoFocus />
      </Field>
      <div className="flex justify-end gap-2">
        <SmallButton onClick={onClose} disabled={busy}>
          Cancel
        </SmallButton>
        <SmallButton
          tone={tone}
          busy={busy}
          disabled={required && note.trim().length < 3}
          onClick={async () => {
            setBusy(true);
            const ok = await onSubmit(note.trim());
            setBusy(false);
            if (ok) onClose();
          }}
        >
          {confirmLabel}
        </SmallButton>
      </div>
    </Modal>
  );
}

const MONEY_KEYS = ["amount_paise", "approved_paise", "requested_paise", "verified_paise", "total_paise", "gross_paise", "net_paise"];

function summary(v: Record<string, unknown> | null): string {
  if (!v) return "";
  const parts: string[] = [];
  for (const k of MONEY_KEYS) if (typeof v[k] === "number") parts.push(formatINR(v[k] as number));
  for (const k of ["utr", "reference", "version_no", "name", "kind"]) if (v[k]) parts.push(`${k === "version_no" ? "v" : ""}${String(v[k])}`);
  return parts.join(" · ");
}

/** Who did what, when (fin_audit). */
export function HistoryList({ rows, refOf }: { rows: HistoryRow[]; refOf?: (r: HistoryRow) => string | null }) {
  if (!rows.length) return <p className="m-0 font-ui text-[14px] text-ignite-muted">No history yet.</p>;
  return (
    <ol className="m-0 flex list-none flex-col gap-2.5 border-l-2 border-ignite-edge/[0.1] p-0 pl-4">
      {rows.map((r) => {
        const ref = refOf?.(r);
        const extra = summary(r.new_value);
        return (
          <li key={r.id} className="relative font-ui text-[13px] leading-[1.45] text-ignite-ink">
            <span className="absolute -left-[21px] top-[6px] h-2 w-2 rounded-full bg-ignite-magenta" />
            <div className="flex flex-wrap gap-x-2">
              <span className="font-semibold">{auditLabel(r.action)}</span>
              {ref && <span className="text-ignite-muted">{ref}</span>}
              {extra && <span className="text-ignite-muted">· {extra}</span>}
            </div>
            <div className="text-[12px] text-ignite-muted">
              {r.actor_name ?? "System"} · <When value={r.created_at} time />
              {r.txn_ref ? ` · ${r.txn_ref}` : ""}
            </div>
            {r.reason && <div className="mt-0.5 text-[13px] italic text-ignite-ink-soft">“{r.reason}”</div>}
          </li>
        );
      })}
    </ol>
  );
}
