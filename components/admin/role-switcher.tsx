"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Repeat } from "lucide-react";
import { switchActiveRole } from "@/app/actions/profile";
import { roleLabel, sortRoles } from "@/lib/roles";
import { Spinner } from "@/components/admin/ui";
import { cn } from "@/lib/utils";

/**
 * For staff who hold several roles (e.g. Admin + Judge): pick the one to act
 * as. The whole dashboard, and every permission, follows the active role.
 * "sidebar" sits in the dark desktop sidebar; "compact" in the phone top bar.
 */
export function RoleSwitcher({ role, roles, variant }: { role: string; roles: string[]; variant: "sidebar" | "compact" }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const ordered = sortRoles(roles);

  async function go(next: string) {
    if (next === role || busy) return;
    setBusy(next);
    const res = await switchActiveRole(next);
    if (!res.success) {
      setBusy(null);
      toast.error(res.error);
      return;
    }
    toast.success(`You're now acting as ${roleLabel(next)}.`);
    router.push("/dashboard");
    router.refresh();
    // The page reloads with the new role; keep the spinner until it does.
    setTimeout(() => setBusy(null), 4000);
  }

  if (variant === "compact") {
    return (
      <label className="flex items-center gap-1.5">
        <span className="sr-only">Acting as</span>
        {busy ? <Spinner className="h-3 w-3" /> : <Repeat className="h-3.5 w-3.5 text-ignite-muted" aria-hidden />}
        <select
          value={busy ?? role}
          disabled={Boolean(busy)}
          onChange={(e) => go(e.target.value)}
          className="rounded-lg border border-ignite-edge/[0.14] bg-ignite-surface px-2 py-1 font-ui text-[12px] font-bold uppercase tracking-[0.1em] text-ignite-ink"
        >
          {ordered.map((r) => (
            <option key={r} value={r}>
              {roleLabel(r)}
            </option>
          ))}
        </select>
      </label>
    );
  }

  return (
    <div className="flex flex-col gap-1.5 rounded-xl bg-white/[0.04] p-2 ring-1 ring-white/[0.06]">
      <span className="flex items-center gap-1.5 px-1 font-ui text-[10.5px] font-bold uppercase tracking-[0.14em] text-ignite-on-dark/70">
        <Repeat className="h-3 w-3" aria-hidden /> Acting as
      </span>
      <div className="flex flex-col gap-1" role="radiogroup" aria-label="Acting as">
        {ordered.map((r) => {
          const active = r === role;
          return (
            <button
              key={r}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={Boolean(busy)}
              onClick={() => go(r)}
              className={cn(
                "flex items-center justify-between rounded-lg px-2.5 py-1.5 text-left font-ui text-[13px] transition-colors disabled:cursor-wait",
                active ? "bg-white/[0.12] font-bold text-white" : "font-medium text-ignite-on-dark hover:bg-white/[0.06] hover:text-white",
              )}
            >
              <span>{roleLabel(r)}</span>
              {busy === r ? <Spinner className="h-3 w-3" /> : active ? <span className="h-1.5 w-1.5 rounded-full bg-brand-gradient" aria-hidden /> : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
