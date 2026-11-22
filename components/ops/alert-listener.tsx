"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { getMyNewAlerts, markAlertsRead } from "@/app/actions/alerts";

const POLL_MS = 20_000;

/**
 * In-app alerts for every signed-in staff page: registers the push service
 * worker, then checks for new alerts every 20 seconds while the tab is
 * visible and shows each one as a banner (with a short tone for help and
 * power-nap alerts). Push notifications cover the time gdash is closed.
 */
export function AlertListener() {
  const router = useRouter();
  const shown = useRef(new Set<string>());

  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => undefined);
    }
  }, []);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function check() {
      if (document.visibilityState === "visible") {
        const res = await getMyNewAlerts().catch(() => null);
        if (res?.success && res.alerts.length) {
          const fresh = res.alerts.filter((a) => !shown.current.has(a.id));
          for (const a of fresh) {
            shown.current.add(a.id);
            const urgent = a.kind === "help" || a.kind === "nap";
            if (urgent) beep();
            toast(a.title, {
              description: a.body ?? undefined,
              duration: urgent ? Infinity : 12_000,
              action: a.url ? { label: "Open", onClick: () => router.push(a.url!) } : undefined,
            });
          }
          if (fresh.length) await markAlertsRead(fresh.map((a) => a.id)).catch(() => undefined);
        }
      }
      if (!stopped) timer = setTimeout(check, POLL_MS);
    }

    void check();
    const onVisible = () => document.visibilityState === "visible" && void check();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [router]);

  return null;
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
