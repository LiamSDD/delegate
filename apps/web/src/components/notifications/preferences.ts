"use client";

import { useCallback, useSyncExternalStore } from "react";

import {
  DEFAULT_NOTIFICATION_PREFS,
  NOTIFICATION_PREFS_KEY,
  type NotificationPrefs,
  NOTIFICATIONS_SEEN_KEY,
  parseNotificationPrefs,
} from "@/lib/notifications";

const CHANGE_EVENT = "delegate:notification-prefs";

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    return;
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

function subscribe(onChange: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === NOTIFICATION_PREFS_KEY || event.key === NOTIFICATIONS_SEEN_KEY) onChange();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

let cachedRaw: string | null | undefined;
let cachedPrefs: NotificationPrefs = DEFAULT_NOTIFICATION_PREFS;

function prefsSnapshot(): NotificationPrefs {
  const raw = read(NOTIFICATION_PREFS_KEY);
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedPrefs = parseNotificationPrefs(raw);
  }
  return cachedPrefs;
}

function serverPrefs(): NotificationPrefs {
  return DEFAULT_NOTIFICATION_PREFS;
}

function seenSnapshot(): number {
  const value = Number(read(NOTIFICATIONS_SEEN_KEY) ?? "0");
  return Number.isFinite(value) ? value : 0;
}

function serverSeen(): number {
  return 0;
}

export function useNotificationPrefs(): [NotificationPrefs, (next: NotificationPrefs) => void] {
  const prefs = useSyncExternalStore(subscribe, prefsSnapshot, serverPrefs);
  const save = useCallback((next: NotificationPrefs) => {
    write(NOTIFICATION_PREFS_KEY, JSON.stringify(next));
  }, []);
  return [prefs, save];
}

export function useNotificationsSeen(): [number, (at: number) => void] {
  const seen = useSyncExternalStore(subscribe, seenSnapshot, serverSeen);
  const markSeen = useCallback((at: number) => {
    write(NOTIFICATIONS_SEEN_KEY, String(at));
  }, []);
  return [seen, markSeen];
}

export type BrowserPermission = NotificationPermission | "unsupported";

export function browserPermission(): BrowserPermission {
  return typeof window === "undefined" || !("Notification" in window)
    ? "unsupported"
    : Notification.permission;
}
