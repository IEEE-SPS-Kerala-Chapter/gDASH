"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Bell, Send } from "lucide-react";
import {
  createMyTelegramLink,
  removePushSubscription,
  savePushSubscription,
  sendMeTestAlert,
  unlinkMyTelegram,
  type MyAlertStatus,
} from "@/app/actions/alerts";
import { Badge, Panel, SecondaryButton, SectionLabel } from "@/components/admin/ui";

type PushState = "checking" | "unsupported" | "needs-install" | "blocked" | "off" | "on";

function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padded = (base64 + "=".repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded);
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

function isIos(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}
function isStandalone(): boolean {
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
}

/** "Alerts on this device": web push, Telegram and a self-test, in My shift. */
export function AlertsPanel({ status }: { status: MyAlertStatus }) {
  const [push, setPush] = useState<PushState>("checking");
  const [busy, setBusy] = useState<string | null>(null);
  const [telegramLinked, setTelegramLinked] = useState(status.telegramLinked);

  useEffect(() => {
    void (async () => {
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
        setPush(isIos() && !isStandalone() ? "needs-install" : "unsupported");
        return;
      }
      if (Notification.permission === "denied") return setPush("blocked");
      const reg = await navigator.serviceWorker.getRegistration("/");
      const sub = await reg?.pushManager.getSubscription();
      setPush(sub ? "on" : "off");
    })();
  }, []);

  async function enablePush() {
    if (!status.vapidPublicKey) return toast.error("Push alerts aren’t configured on this site yet.");
    setBusy("push");
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setPush(permission === "denied" ? "blocked" : "off");
        return;
      }
      const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      await navigator.serviceWorker.ready;
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(status.vapidPublicKey) as BufferSource,
        }));
      const res = await savePushSubscription(sub.toJSON(), navigator.userAgent);
      if (!res.success) {
        await sub.unsubscribe().catch(() => undefined);
        return toast.error(res.error);
      }
      setPush("on");
      toast.success("Alerts are on for this device.");
    } catch {
      toast.error("This browser couldn’t turn on alerts.");
    } finally {
      setBusy(null);
    }
  }

  async function disablePush() {
    setBusy("push");
    try {
      const reg = await navigator.serviceWorker.getRegistration("/");
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        await removePushSubscription(sub.endpoint);
        await sub.unsubscribe();
      }
      setPush("off");
      toast.success("Alerts are off for this device.");
    } finally {
      setBusy(null);
    }
  }

  async function test() {
    setBusy("test");
    const res = await sendMeTestAlert();
    setBusy(null);
    if (!res.success) return toast.error(res.error);
    const parts = [`${res.push} device${res.push === 1 ? "" : "s"}`];
    if (res.telegram) parts.push("Telegram");
    toast.success(`Test sent: in gdash, ${parts.join(", ")}.`);
  }

  async function connectTelegram() {
    setBusy("tg");
    const res = await createMyTelegramLink();
    setBusy(null);
    if (!res.success) return toast.error(res.error);
    window.open(res.url, "_blank", "noopener,noreferrer");
    toast.message("Telegram opened. Tap Start there to finish connecting.", { duration: 10_000 });
  }

  async function disconnectTelegram() {
    setBusy("tg");
    const res = await unlinkMyTelegram();
    setBusy(null);
    if (!res.success) return toast.error(res.error);
    setTelegramLinked(false);
    toast.success("Telegram disconnected.");
  }

  const pushText: Record<PushState, string> = {
    checking: "Checking this device…",
    unsupported: "This browser can’t receive push alerts. You’ll still see them while gdash is open.",
    "needs-install": "On iPhone: tap Share → Add to Home Screen, open gdash from there, then turn alerts on.",
    blocked: "Notifications are blocked for gdash. Allow them in your browser’s site settings, then come back.",
    off: "Get alerts on this phone even when gdash is closed.",
    on: "Alerts reach this device even when gdash is closed.",
  };

  return (
    <Panel className="flex flex-col gap-4 px-5 py-5">
      <div className="flex items-center justify-between gap-2">
        <SectionLabel>Alerts</SectionLabel>
        <SecondaryButton type="button" onClick={test} disabled={busy !== null}>
          <span className="flex items-center gap-1.5">
            <Send className="h-3.5 w-3.5" /> Send me a test
          </span>
        </SecondaryButton>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <Bell className="mt-0.5 h-5 w-5 flex-none text-ignite-magenta" />
          <div className="flex flex-col gap-1">
            <span className="flex items-center gap-2 font-ui text-[15px] font-semibold text-ignite-ink">
              Phone notifications {push === "on" && <Badge variant="success">On</Badge>}
            </span>
            <span className="font-ui text-[13px] text-ignite-muted">{pushText[push]}</span>
          </div>
        </div>
        {(push === "off" || push === "on") && (
          <SecondaryButton type="button" onClick={push === "on" ? disablePush : enablePush} disabled={busy !== null}>
            {busy === "push" ? "Please wait…" : push === "on" ? "Turn off" : "Turn on"}
          </SecondaryButton>
        )}
      </div>

      {status.telegramAvailable && (
        <div className="flex flex-col gap-2 border-t border-ignite-edge/[0.08] pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-col gap-1">
            <span className="flex items-center gap-2 font-ui text-[15px] font-semibold text-ignite-ink">
              Telegram {telegramLinked && <Badge variant="success">Connected</Badge>}
            </span>
            <span className="font-ui text-[13px] text-ignite-muted">
              {telegramLinked ? "Your alerts also arrive in Telegram." : "Also get your alerts as Telegram messages."}
            </span>
          </div>
          <SecondaryButton type="button" onClick={telegramLinked ? disconnectTelegram : connectTelegram} disabled={busy !== null}>
            {busy === "tg" ? "Please wait…" : telegramLinked ? "Disconnect" : "Connect Telegram"}
          </SecondaryButton>
        </div>
      )}
    </Panel>
  );
}
