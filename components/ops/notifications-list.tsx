"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { getMyNotifications, markAlertsRead, markAllAlertsRead, type InAppAlert } from "@/app/actions/alerts";
import { Badge, Panel, PrimaryButton, SecondaryButton, SegmentedToggle, Select } from "@/components/admin/ui";
import { ALERTS_CHANGED } from "@/components/ops/notification-bell";
import { MessageComposer, type ComposeTarget } from "@/components/ops/message-composer";
import { formatIstDateTime } from "@/lib/ops-format";
import { cn } from "@/lib/utils";

const KIND_LABELS: Record<string, string> = {
  message: "Message",
  announcement: "Announcement",
  system: "Update",
  help: "Help request",
  nap: "Power nap",
  test: "Test",
};
const KIND_VARIANT: Record<string, "neutral" | "warn" | "success" | "danger"> = {
  message: "warn",
  announcement: "success",
  system: "neutral",
  help: "danger",
  nap: "warn",
  test: "neutral",
};

function timeAgo(iso: string, now: number): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return formatIstDateTime(iso);
}

export function NotificationsList({
  initialItems,
  initialHasMore,
  committees,
  initialCompose,
}: {
  initialItems: InAppAlert[];
  initialHasMore: boolean;
  /** Committees the person may message (their own). */
  committees: { id: string; name: string }[];
  initialCompose?: ComposeTarget | null;
}) {
  const router = useRouter();
  const [compose, setCompose] = useState<ComposeTarget | null>(initialCompose ?? null);
  const [items, setItems] = useState(initialItems);
  const [hasMore, setHasMore] = useState(initialHasMore);
  const [show, setShow] = useState<"all" | "unread">("all");
  const [kind, setKind] = useState("");
  const [loading, setLoading] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  async function load(reset: boolean, nextShow = show, nextKind = kind) {
    setLoading(true);
    const res = await getMyNotifications({
      unreadOnly: nextShow === "unread",
      kind: nextKind || undefined,
      before: reset ? undefined : items[items.length - 1]?.created_at,
    });
    setLoading(false);
    if (!res.success) return toast.error(res.error);
    setItems(reset ? res.items : [...items, ...res.items]);
    setHasMore(res.hasMore);
  }

  async function open(a: InAppAlert) {
    if (!a.read_at) {
      setItems((list) => list.map((x) => (x.id === a.id ? { ...x, read_at: new Date().toISOString() } : x)));
      await markAlertsRead([a.id]);
      window.dispatchEvent(new Event(ALERTS_CHANGED));
    }
    if (a.url && a.url !== "/dashboard/notifications") router.push(a.url);
  }

  async function markAll() {
    const res = await markAllAlertsRead();
    if (!res.success) return toast.error(res.error);
    const stamp = new Date().toISOString();
    setItems((list) => (show === "unread" ? [] : list.map((x) => ({ ...x, read_at: x.read_at ?? stamp }))));
    window.dispatchEvent(new Event(ALERTS_CHANGED));
    toast.success("All marked as read.");
  }

  const anyUnread = items.some((a) => !a.read_at);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <SegmentedToggle
          value={show}
          onChange={(v) => {
            setShow(v);
            void load(true, v, kind);
          }}
          options={[
            { value: "all", label: "All" },
            { value: "unread", label: "Unread" },
          ]}
        />
        <Select
          aria-label="Type of alert"
          value={kind}
          onChange={(e) => {
            setKind(e.target.value);
            void load(true, show, e.target.value);
          }}
          className="!w-auto !py-2 !text-[13px]"
        >
          <option value="">All types</option>
          {Object.entries(KIND_LABELS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </Select>
        <div className="flex-1" />
        <SecondaryButton type="button" onClick={markAll} disabled={!anyUnread}>
          Mark all as read
        </SecondaryButton>
        <PrimaryButton type="button" onClick={() => setCompose({ mode: "new" })} className="!w-auto !px-5 !py-2.5 !text-[14px]">
          New message
        </PrimaryButton>
      </div>

      {compose && (
        <MessageComposer
          key={compose.mode === "reply" ? compose.replyTo : "new"}
          target={compose}
          committees={committees}
          onDone={() => {
            setCompose(null);
            void load(true);
          }}
        />
      )}

      {items.length === 0 ? (
        <Panel className="px-6 py-10 text-center">
          <p className="m-0 font-ui text-[15px] text-ignite-muted">{show === "unread" ? "No unread notifications." : "No notifications yet."}</p>
        </Panel>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {items.map((a) => (
            <li
              key={a.id}
              className={cn(
                "flex flex-col gap-2 rounded-[16px] border px-4 py-3.5 transition-colors sm:flex-row sm:items-start",
                a.read_at
                  ? "border-ignite-edge/[0.07] bg-ignite-surface hover:bg-ignite-lavender/40"
                  : "border-ignite-magenta/40 bg-ignite-lavender/60 hover:bg-ignite-lavender",
              )}
            >
              <button type="button" onClick={() => open(a)} className="flex min-w-0 flex-1 flex-col gap-1.5 text-left">
                <div className="flex flex-wrap items-center gap-2">
                  {!a.read_at && <span className="h-2 w-2 flex-none rounded-full bg-ignite-magenta" aria-label="Unread" />}
                  <Badge variant={KIND_VARIANT[a.kind] ?? "neutral"}>{KIND_LABELS[a.kind] ?? a.kind}</Badge>
                  <span className="font-ui text-[12px] text-ignite-muted" title={formatIstDateTime(a.created_at)}>
                    {timeAgo(a.created_at, now)}
                  </span>
                </div>
                <span className={cn("font-ui text-[15px] text-ignite-ink", !a.read_at && "font-bold")}>{a.title}</span>
                {a.body && <span className="whitespace-pre-line font-ui text-[14px] text-ignite-ink-soft">{a.body}</span>}
                <span className="font-ui text-[12px] text-ignite-muted">
                  {a.sender ? `From ${a.sender}` : "From gdash"}
                  {a.audience ? ` → ${a.audience}` : ""} · {formatIstDateTime(a.created_at)}
                </span>
              </button>
              {a.canReply && (
                <SecondaryButton
                  type="button"
                  onClick={() => {
                    setCompose({ mode: "reply", replyTo: a.id, sender: a.sender ?? "the sender", title: a.title });
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }}
                >
                  Reply
                </SecondaryButton>
              )}
            </li>
          ))}
        </ul>
      )}

      {hasMore && (
        <div className="self-center">
          <SecondaryButton type="button" onClick={() => load(false)} disabled={loading}>
            {loading ? "Loading…" : "Load more"}
          </SecondaryButton>
        </div>
      )}
    </div>
  );
}
