"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";
import { Bell } from "lucide-react";
import { getAlertFeed } from "@/app/actions/alerts";
import { cn } from "@/lib/utils";

const POLL_MS = 20_000;
const SEEN_KEY = "gdash.seenAlerts";
/** Pages that change read state fire this so the count updates at once. */
export const ALERTS_CHANGED = "gdash:alerts-changed";

function loadSeen(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}
function saveSeen(seen: Set<string>) {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify([...seen].slice(-200)));
  } catch {
    // Private mode etc.: banners may repeat after a reload, nothing worse.
  }
}

/**
 * The bell in the top bar of every staff page. Every 20 seconds (while the
 * tab is visible) it updates the unread count and shows each new alert
 * once as a banner, with a tone for help and power-nap alerts. Alerts stay
 * unread until opened on the Notifications screen. It also registers the
 * push service worker, so phone notifications work once turned on.
 */
export function NotificationBell() {
  const router = useRouter();
  const pathname = usePathname();
  const [unread, setUnread] = useState(0);
  const seen = useRef<Set<string> | null>(null);

  useEffect(() => {
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => undefined);
  }, []);

  const check = useCallback(async () => {
    if (document.visibilityState !== "visible") return;
    const res = await getAlertFeed().catch(() => null);
    if (!res?.success) return;
    setUnread(res.unread);
    seen.current ??= loadSeen();
    const fresh = res.recent.filter((a) => !seen.current!.has(a.id));
    for (const a of fresh) {
      seen.current.add(a.id);
      const urgent = a.kind === "help" || a.kind === "nap";
      if (urgent) beep();
      toast(a.title, {
        description: [a.body, a.sender ? `From ${a.sender}` : null].filter(Boolean).join(" · ") || undefined,
        duration: urgent ? Infinity : 12_000,
        action: { label: "View", onClick: () => router.push(a.url ?? "/dashboard/notifications") },
      });
    }
    if (fresh.length) saveSeen(seen.current);
  }, [router]);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const loop = async () => {
      await check();
      if (!stopped) timer = setTimeout(loop, POLL_MS);
    };
    void loop();
    const onVisible = () => document.visibilityState === "visible" && void check();
    const onChanged = () => void check();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener(ALERTS_CHANGED, onChanged);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener(ALERTS_CHANGED, onChanged);
    };
  }, [check]);

  const active = pathname === "/dashboard/notifications";
  return (
    <Link
      href="/dashboard/notifications"
      aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
      className={cn(
        "relative flex h-9 w-9 items-center justify-center rounded-full border border-ignite-edge/[0.12] text-ignite-ink-soft transition-colors hover:bg-ignite-lavender hover:text-ignite-ink",
        active && "bg-ignite-lavender text-ignite-ink",
      )}
    >
      <Bell className="h-[18px] w-[18px]" />
      {unread > 0 && (
        <span className="absolute -right-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-ignite-danger px-1 font-ui text-[10px] font-bold leading-none text-white">
          {unread > 99 ? "99+" : unread}
        </span>
      )}
    </Link>
  );
}

function beep() {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.2, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.6);
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.6);
    osc.onended = () => void ctx.close();
  } catch {
    // Sound is a nice-to-have; the banner still shows.
  }
}
