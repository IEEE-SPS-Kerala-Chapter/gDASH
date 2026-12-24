"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Badge, Spinner } from "@/components/admin/ui";
import { cn } from "@/lib/utils";
import Link from "next/link";
import { STATUS_SETS, formatDate, formatDateTime, formatINR, formatINRShort, paiseToRupeesInput, rupeesToPaise, usedPercent, type StatusSet } from "@/lib/finance";

/** Shared bits of the Finance screens. */

export function StatusBadge({ set, status }: { set: StatusSet; status: string | null | undefined }) {
  if (!status) return null;
  const meta = STATUS_SETS[set][status];
  return <Badge variant={meta?.variant ?? "neutral"}>{meta?.label ?? status}</Badge>;
}

/** A titled block inside a detail page. */
export function Section({ title, actions, children, className }: { title: string; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("flex flex-col gap-3 rounded-[20px] border border-ignite-edge/[0.07] bg-ignite-surface p-4 shadow-[0_1px_6px_rgba(0,0,0,0.06)] sm:p-5", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="m-0 font-display text-[17px] font-bold text-ignite-ink">{title}</h2>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

/** Label/value pairs in a responsive grid. */
export function Facts({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="m-0 grid grid-cols-1 gap-x-6 gap-y-2.5 sm:grid-cols-2">
      {items
        .filter(([, v]) => v !== null && v !== undefined && v !== "")
        .map(([k, v]) => (
          <div key={k} className="flex min-w-0 flex-col gap-0.5">
            <dt className="font-ui text-[11px] font-bold uppercase tracking-[0.1em] text-ignite-muted">{k}</dt>
            <dd className="m-0 break-words font-ui text-[14px] text-ignite-ink">{v}</dd>
          </div>
        ))}
    </dl>
  );
}

/** A plain table that scrolls sideways on phones. */
export function Table({ head, children, empty }: { head: ReactNode[]; children: ReactNode; empty?: ReactNode }) {
  return (
    <div className="-mx-1 overflow-x-auto px-1">
      <table className="w-full min-w-[640px] border-collapse font-ui text-[13px]">
        <thead>
          <tr className="border-b border-ignite-edge/[0.1] text-left">
            {head.map((h, i) => (
              <th key={i} className="whitespace-nowrap px-2 py-2 font-ui text-[11px] font-bold uppercase tracking-[0.08em] text-ignite-muted">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
      {empty}
    </div>
  );
}

export function Td({ children, className, right }: { children?: ReactNode; className?: string; right?: boolean }) {
  return <td className={cn("border-b border-ignite-edge/[0.06] px-2 py-2.5 align-top text-ignite-ink", right && "text-right tabular-nums", className)}>{children}</td>;
}

export function RowLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="font-semibold text-ignite-magenta underline-offset-2 hover:underline">
      {children}
    </Link>
  );
}

export function Notice({ tone = "neutral", children }: { tone?: "neutral" | "warn" | "danger" | "success"; children: ReactNode }) {
  return (
    <div
      className={cn(
        "rounded-2xl px-4 py-3 font-ui text-[13px] leading-[1.5]",
        tone === "neutral" && "bg-ignite-lavender text-ignite-ink",
        tone === "warn" && "bg-ignite-warn-pale text-ignite-warn",
        tone === "danger" && "bg-ignite-danger-pale text-ignite-danger",
        tone === "success" && "bg-ignite-success-pale text-ignite-success",
      )}
    >
      {children}
    </div>
  );
}

export function When({ value, time = false }: { value: string | null | undefined; time?: boolean }) {
  return <span className="whitespace-nowrap">{time ? formatDateTime(value) : formatDate(value)}</span>;
}

/**
 * Rupee amount input. Holds the text the person typed and reports paise
 * (or null while it isn't a valid amount).
 */
export function MoneyInput({
  value,
  onChange,
  placeholder = "0",
  id,
  required,
  disabled,
  ariaLabel,
}: {
  value: number | null;
  onChange: (paise: number | null) => void;
  placeholder?: string;
  id?: string;
  required?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  const [text, setText] = useState(() => paiseToRupeesInput(value));
  const last = useRef(value);
  // Follow changes from outside (e.g. the calculator filling it in).
  useEffect(() => {
    if (value !== last.current) {
      last.current = value;
      if (rupeesToPaise(text) !== value) setText(paiseToRupeesInput(value));
    }
  }, [value, text]);

  return (
    <div className="relative">
      <span className="pointer-events-none absolute left-[15px] top-1/2 -translate-y-1/2 font-ui text-[16px] text-ignite-muted">₹</span>
      <input
        id={id}
        inputMode="decimal"
        autoComplete="off"
        required={required}
        disabled={disabled}
        aria-label={ariaLabel}
        placeholder={placeholder}
        value={text}
        onChange={(e) => {
          const t = e.target.value;
          setText(t);
          const p = t.trim() === "" ? null : rupeesToPaise(t);
          last.current = p;
          onChange(p);
        }}
        className="w-full rounded-xl border border-ignite-edge/[0.12] bg-ignite-surface py-[13px] pl-[32px] pr-[15px] font-ui text-[16px] tabular-nums text-ignite-ink outline-none transition-colors placeholder:text-ignite-faint focus:border-ignite-magenta focus:ring-[3px] focus:ring-ignite-magenta/20 disabled:opacity-60"
      />
    </div>
  );
}

/**
 * How much of a budget is used: spent (solid) and committed (lighter),
 * against the budget. Past 100% the bar turns red.
 */
/** Where a budget stands: decides the bar colour and the label next to it. */
export function budgetState(budgetPaise: number, usedPaise: number): "over" | "near" | "ok" | "unused" {
  if (usedPaise > budgetPaise) return "over";
  if (usedPaise === 0) return "unused";
  return usedPercent(usedPaise, budgetPaise) >= 80 ? "near" : "ok";
}

const BAR_FILL = { over: "bg-ignite-danger", near: "bg-ignite-warn", ok: "bg-ignite-success", unused: "bg-ignite-success" } as const;
const BAR_HATCH = { over: "text-ignite-danger", near: "text-ignite-warn", ok: "text-ignite-success", unused: "text-ignite-success" } as const;

/**
 * Spent is a solid fill, committed (approved, not yet spent) is hatched in the
 * same colour, the rest of the track is what's left. A tick marks 80%.
 */
export function BudgetBar({
  budgetPaise,
  spentPaise,
  committedPaise,
  className,
}: {
  budgetPaise: number;
  spentPaise: number;
  committedPaise: number;
  className?: string;
}) {
  const used = spentPaise + committedPaise;
  const pct = usedPercent(used, budgetPaise);
  const state = budgetState(budgetPaise, used);
  const spentW = budgetPaise > 0 ? Math.min(100, (spentPaise / budgetPaise) * 100) : spentPaise > 0 ? 100 : 0;
  const commW = budgetPaise > 0 ? Math.min(100 - spentW, (committedPaise / budgetPaise) * 100) : 0;
  return (
    <div
      className={cn("relative h-2.5 w-full overflow-hidden rounded-full bg-ignite-lavender ring-1 ring-inset ring-ignite-edge/[0.10]", className)}
      role="meter"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.min(pct, 100)}
      aria-label={`${pct}% of the budget used`}
    >
      <div className="flex h-full gap-[2px]">
        {spentW > 0 && <div className={cn("h-full rounded-full", BAR_FILL[state])} style={{ width: `${spentW}%` }} />}
        {commW > 0 && (
          <div
            className={cn("h-full rounded-full", BAR_HATCH[state])}
            style={{
              width: `${commW}%`,
              backgroundImage: "repeating-linear-gradient(135deg, currentColor 0 3px, transparent 3px 6px)",
              boxShadow: "inset 0 0 0 1px currentColor",
            }}
          />
        )}
      </div>
      <div aria-hidden className="absolute inset-y-0 left-[80%] w-px bg-ignite-edge/30" />
    </div>
  );
}

/** Legend for BudgetBar. */
export function BudgetLegend() {
  const sw = "inline-block h-2.5 w-4 rounded-full";
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-ui text-[12px] text-ignite-muted">
      <span className="inline-flex items-center gap-1.5"><span className={cn(sw, "bg-ignite-success")} /> Spent</span>
      <span className="inline-flex items-center gap-1.5">
        <span className={cn(sw, "text-ignite-success")} style={{ backgroundImage: "repeating-linear-gradient(135deg, currentColor 0 3px, transparent 3px 6px)", boxShadow: "inset 0 0 0 1px currentColor" }} /> Committed
      </span>
      <span className="inline-flex items-center gap-1.5"><span className={cn(sw, "bg-ignite-lavender ring-1 ring-inset ring-ignite-edge/[0.10]")} /> Available</span>
      <span className="inline-flex items-center gap-1.5"><span className="inline-block h-3 w-px bg-ignite-edge/40" /> 80% mark</span>
      <span>Bar turns amber from 80% used, red over budget.</span>
    </div>
  );
}

const STATE_LABEL = {
  over: { text: "Over budget", cls: "bg-ignite-danger/10 text-ignite-danger", icon: "▲" },
  near: { text: "Near limit", cls: "bg-ignite-warn/10 text-ignite-warn", icon: "●" },
  ok: { text: "On track", cls: "bg-ignite-success/10 text-ignite-success", icon: "✓" },
  unused: { text: "Not used yet", cls: "bg-ignite-lavender text-ignite-muted", icon: "○" },
} as const;

/** One card per category: name, share of the total, % used, status, bar and figures. */
export function CategoryBudgets({
  categories,
  totalBudgetPaise,
}: {
  categories: { id: string; name: string; budget: number; committed: number; actual: number; available: number }[];
  totalBudgetPaise: number;
}) {
  return (
    <div className="flex flex-col gap-2.5">
      <BudgetLegend />
      <ul className="m-0 grid list-none grid-cols-1 gap-2.5 p-0 md:grid-cols-2">
        {categories.map((c) => {
          const used = c.actual + c.committed;
          const state = budgetState(c.budget, used);
          const label = STATE_LABEL[state];
          const share = totalBudgetPaise > 0 ? Math.round((c.budget / totalBudgetPaise) * 1000) / 10 : 0;
          return (
            <li
              key={c.id}
              className={cn(
                "flex flex-col gap-2.5 rounded-2xl border border-l-4 bg-ignite-surface px-4 py-3",
                state === "over" ? "border-ignite-danger/30 border-l-ignite-danger" : state === "near" ? "border-ignite-warn/30 border-l-ignite-warn" : state === "ok" ? "border-ignite-edge/[0.08] border-l-ignite-success" : "border-ignite-edge/[0.08] border-l-ignite-edge/20"
              )}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 flex-col">
                  <span className="truncate font-display text-[15px] font-bold text-ignite-ink">{c.name}</span>
                  <span className="font-ui text-[12px] text-ignite-muted">{share}% of the total budget</span>
                </div>
                <div className="flex flex-none flex-col items-end gap-1">
                  <span className="font-display text-[20px] font-bold leading-none tabular-nums text-ignite-ink">{usedPercent(used, c.budget)}%</span>
                  <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-ui text-[11px] font-bold", label.cls)}>
                    <span aria-hidden>{label.icon}</span> {label.text}
                  </span>
                </div>
              </div>
              <BudgetBar budgetPaise={c.budget} spentPaise={c.actual} committedPaise={c.committed} />
              <dl className="m-0 grid grid-cols-4 gap-2 font-ui text-[12px]">
                {(
                  [
                    ["Budget", c.budget],
                    ["Spent", c.actual],
                    ["Committed", c.committed],
                    ["Available", c.available],
                  ] as const
                ).map(([k, val]) => (
                  <div key={k} className="flex min-w-0 flex-col">
                    <dt className="text-ignite-muted">{k}</dt>
                    <dd className={cn("m-0 truncate font-semibold tabular-nums", k === "Available" && val < 0 ? "text-ignite-danger" : "text-ignite-ink")} title={formatINR(val)}>
                      {formatINRShort(val)}
                    </dd>
                  </div>
                ))}
              </dl>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function Stat({ label, value, hint, tone }: { label: string; value: string; hint?: ReactNode; tone?: "danger" | "success" | "warn" }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-2xl border border-ignite-edge/[0.07] bg-ignite-surface px-4 py-3.5">
      <span className="font-ui text-[11px] font-bold uppercase tracking-[0.12em] text-ignite-muted">{label}</span>
      <span
        className={cn(
          "truncate font-display text-[22px] font-bold tabular-nums tracking-[-0.01em]",
          tone === "danger" ? "text-ignite-danger" : tone === "success" ? "text-ignite-success" : tone === "warn" ? "text-ignite-warn" : "text-ignite-ink",
        )}
      >
        {value}
      </span>
      {hint && <span className="font-ui text-[12px] leading-[1.4] text-ignite-muted">{hint}</span>}
    </div>
  );
}

/** A plain dialog for forms (ConfirmDialog is for destructive actions). */
export function Modal({
  title,
  children,
  onClose,
  busy = false,
  wide = false,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  busy?: boolean;
  wide?: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={() => !busy && onClose()}
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={cn(
          "flex max-h-[92vh] w-full flex-col gap-4 overflow-y-auto rounded-t-[20px] bg-ignite-surface p-5 font-ui shadow-2xl sm:rounded-[20px] sm:p-6",
          wide ? "sm:max-w-[640px]" : "sm:max-w-[460px]",
        )}
      >
        <div className="flex items-start justify-between gap-3">
          <h2 className="m-0 font-display text-[19px] font-bold text-ignite-ink">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close"
            className="-mr-1 rounded-full px-2 text-[22px] leading-none text-ignite-muted hover:text-ignite-ink disabled:opacity-50"
          >
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function SmallButton({
  children,
  onClick,
  tone = "default",
  disabled,
  busy,
  type = "button",
}: {
  children: ReactNode;
  onClick?: () => void;
  tone?: "default" | "primary" | "danger" | "success";
  disabled?: boolean;
  busy?: boolean;
  type?: "button" | "submit";
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled || busy}
      className={cn(
        "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-4 py-2 font-ui text-[13px] font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-50",
        tone === "primary" && "bg-ignite-primary text-ignite-on-primary hover:bg-ignite-primary-hover",
        tone === "success" && "bg-ignite-success text-white hover:opacity-90",
        tone === "danger" && "border border-ignite-danger/40 text-ignite-danger hover:bg-ignite-danger-pale",
        tone === "default" && "border border-ignite-edge/[0.16] text-ignite-ink hover:bg-ignite-lavender",
      )}
    >
      {busy && <Spinner className="h-3.5 w-3.5" />}
      {children}
    </button>
  );
}

export function Money({ paise, className }: { paise: number | null | undefined; className?: string }) {
  return <span className={cn("tabular-nums", className)}>{formatINR(paise)}</span>;
}

export function EmptyState({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-[20px] border border-dashed border-ignite-edge/[0.14] px-6 py-10 text-center font-ui text-[14px] text-ignite-muted">
      {children}
    </div>
  );
}
