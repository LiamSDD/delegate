"use client";

import { Bell } from "lucide-react";
import Link from "next/link";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";

import { requestJson } from "@/lib/client-request";
import {
  type AppNotification,
  freshForBrowser,
  NOTIFICATION_KIND_COPY,
  NOTIFICATIONS_PATH,
  NotificationsReplySchema,
  TITLE_PREFIX,
  titleWithCount,
  unreadCount,
  visibleNotifications,
} from "@/lib/notifications";
import { cn } from "@/lib/utils";

import { browserPermission, useNotificationPrefs, useNotificationsSeen } from "./preferences";

export const NOTIFICATIONS_POLL_MS = 30_000;

type FeedState =
  { status: "loading" } | { status: "ready"; items: readonly AppNotification[]; failed: boolean };

interface NotificationsValue {
  items: readonly AppNotification[];
  unread: number;
  loading: boolean;
  failed: boolean;
  markAllRead: () => void;
  refresh: () => void;
}

const NotificationsContext = createContext<NotificationsValue | null>(null);

export function useNotifications(): NotificationsValue {
  const value = useContext(NotificationsContext);
  if (value === null) throw new Error("useNotifications must be used inside NotificationsProvider");
  return value;
}

function useFeed(): [FeedState, () => void] {
  const [state, setState] = useState<FeedState>({ status: "loading" });
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => {
    setTick((current) => current + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void requestJson(NOTIFICATIONS_PATH, NotificationsReplySchema, {
      signal: controller.signal,
    }).then((reply) => {
      if (controller.signal.aborted) return;
      setState((current) =>
        reply.ok
          ? { status: "ready", items: reply.data.items, failed: false }
          : {
              status: "ready",
              items: current.status === "ready" ? current.items : [],
              failed: true,
            },
      );
    });
    return () => {
      controller.abort();
    };
  }, [tick]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, NOTIFICATIONS_POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [refresh]);

  return [state, refresh];
}

function useTitleCount(count: number) {
  useEffect(() => {
    const apply = () => {
      const next = titleWithCount(document.title, count);
      if (next !== document.title) document.title = next;
    };
    apply();
    const title = document.querySelector("title");
    if (title === null) return;
    const observer = new MutationObserver(() => {
      if (count > 0 ? !TITLE_PREFIX.test(document.title) : TITLE_PREFIX.test(document.title))
        apply();
    });
    observer.observe(title, { childList: true, characterData: true, subtree: true });
    return () => {
      observer.disconnect();
      document.title = titleWithCount(document.title, 0);
    };
  }, [count]);
}

function useBrowserAlerts(items: readonly AppNotification[], enabled: boolean) {
  const announced = useRef<Set<string> | null>(null);
  const openedAt = useRef(0);
  useEffect(() => {
    if (openedAt.current === 0) openedAt.current = Date.now();
    if (announced.current === null) {
      announced.current = new Set(items.map((item) => item.id));
      return;
    }
    const seen = announced.current;
    const fresh = freshForBrowser(items, seen, openedAt.current);
    for (const item of items) seen.add(item.id);
    if (!enabled || browserPermission() !== "granted" || document.visibilityState === "visible")
      return;
    for (const item of fresh.slice(0, 3)) {
      const alert = new Notification(item.title, { body: item.detail, tag: item.id });
      alert.onclick = () => {
        window.focus();
        window.location.assign(item.href);
      };
    }
  }, [items, enabled]);
}

export function NotificationsProvider({ children }: { children: ReactNode }) {
  const [feed, refresh] = useFeed();
  const [prefs] = useNotificationPrefs();
  const [seenAt, markSeen] = useNotificationsSeen();
  const items = useMemo(
    () => visibleNotifications(feed.status === "ready" ? feed.items : [], prefs),
    [feed, prefs],
  );
  const unread = unreadCount(items, seenAt);
  useTitleCount(unread);
  useBrowserAlerts(items, prefs.browser);

  const markAllRead = useCallback(() => {
    markSeen(Date.now());
  }, [markSeen]);

  const value = useMemo(
    () => ({
      items,
      unread,
      loading: feed.status === "loading",
      failed: feed.status === "ready" && feed.failed,
      markAllRead,
      refresh,
    }),
    [items, unread, feed, markAllRead, refresh],
  );
  return <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>;
}

const timeFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

function NotificationRow({
  item,
  unread,
  onOpen,
}: {
  item: AppNotification;
  unread: boolean;
  onOpen: () => void;
}) {
  return (
    <li>
      <Link
        href={item.href}
        onClick={onOpen}
        className="flex min-w-0 gap-3 rounded-md px-3 py-2.5 transition-colors hover:bg-surface-2"
      >
        <span
          aria-hidden="true"
          className={cn(
            "mt-1.5 size-1.5 shrink-0 rounded-full",
            unread
              ? item.kind === "failure"
                ? "bg-danger"
                : item.kind === "approval"
                  ? "bg-warning"
                  : "bg-accent"
              : "bg-transparent",
          )}
        />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-sm font-medium break-words text-text">{item.title}</span>
          <span className="text-xs break-words text-text-muted">{item.detail}</span>
          <span className="text-2xs text-text-subtle tabular">
            {NOTIFICATION_KIND_COPY[item.kind].label} ·{" "}
            <time dateTime={item.at}>{timeFormat.format(new Date(item.at))}</time>
          </span>
        </span>
      </Link>
    </li>
  );
}

export function NotificationBell({
  className,
  align = "start",
}: {
  className?: string;
  align?: "start" | "end";
}) {
  const { items, unread, loading, failed, markAllRead, refresh } = useNotifications();
  const [seenAt] = useNotificationsSeen();
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const titleId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (wrapper.current !== null && !wrapper.current.contains(event.target as Node))
        setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const label = unread === 0 ? "Notifications" : `Notifications, ${String(unread)} new or waiting`;

  return (
    <div ref={wrapper} className={cn("relative", className)}>
      <button
        type="button"
        onClick={() => {
          setOpen((current) => !current);
          if (!open) refresh();
        }}
        aria-label={label}
        aria-expanded={open}
        aria-controls={panelId}
        title={label}
        className="btn btn-ghost btn-sm btn-icon relative"
      >
        <Bell strokeWidth={1.75} aria-hidden="true" />
        {unread === 0 ? null : (
          <span
            aria-hidden="true"
            className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-sm bg-accent px-1 text-2xs leading-none font-semibold text-accent-fg tabular"
          >
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>
      {open ? (
        <div
          id={panelId}
          role="dialog"
          aria-labelledby={titleId}
          className={cn(
            "popover absolute top-full z-50 mt-2 flex max-h-[min(28rem,70dvh)] w-[min(22rem,calc(100vw-2rem))] animate-pop-in flex-col overflow-hidden",
            align === "start" ? "left-0" : "right-0",
          )}
        >
          <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2.5">
            <h2 id={titleId} className="title-card">
              Notifications
            </h2>
            <span className="flex items-center gap-1">
              {unread === 0 ? null : (
                <button type="button" onClick={markAllRead} className="btn btn-ghost btn-xs">
                  Mark all read
                </button>
              )}
              <Link
                href="/settings/notifications"
                onClick={() => {
                  setOpen(false);
                }}
                className="btn btn-ghost btn-xs"
              >
                Settings
              </Link>
            </span>
          </div>
          <div className="min-h-0 overflow-y-auto p-1.5">
            {loading ? (
              <div className="flex flex-col gap-2 px-3 py-3" aria-hidden="true">
                <span className="skeleton h-3.5 w-3/4" />
                <span className="skeleton h-3 w-1/2" />
              </div>
            ) : items.length === 0 ? (
              <p className="px-3 py-6 text-center text-sm text-text-muted text-pretty">
                Nothing new. Finished builds, approvals waiting for you and failed runs from the
                last 7 days appear here.
              </p>
            ) : (
              <ul className="flex flex-col">
                {items.map((item) => (
                  <NotificationRow
                    key={item.id}
                    item={item}
                    unread={item.kind === "approval" || Date.parse(item.at) > seenAt}
                    onOpen={() => {
                      setOpen(false);
                    }}
                  />
                ))}
              </ul>
            )}
            {failed ? (
              <p role="status" className="px-3 pt-1 pb-2 text-xs text-text-muted">
                Could not check for new notifications just now. Showing the last ones received.
              </p>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
