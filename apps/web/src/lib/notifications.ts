import { z } from "zod";

export const NOTIFICATIONS_PATH = "/api/notifications";
export const NOTIFICATION_KINDS = ["build", "approval", "failure"] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export const NOTIFICATION_KIND_COPY: Record<
  NotificationKind,
  { label: string; description: string }
> = {
  build: {
    label: "Finished builds",
    description: "A Studio project committed a new version.",
  },
  approval: {
    label: "Approvals waiting",
    description: "A plan, a tool call or a change is waiting for your decision.",
  },
  failure: {
    label: "Failed runs",
    description: "A run stopped with an error. Runs you stop yourself are left out.",
  },
};

export const AppNotificationSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(NOTIFICATION_KINDS),
  title: z.string(),
  detail: z.string(),
  href: z.string().startsWith("/"),
  at: z.iso.datetime({ offset: true }),
});
export type AppNotification = z.infer<typeof AppNotificationSchema>;

export const NotificationsReplySchema = z.object({
  now: z.iso.datetime({ offset: true }),
  items: z.array(AppNotificationSchema),
});
export type NotificationsReply = z.infer<typeof NotificationsReplySchema>;

export const NotificationPrefsSchema = z.object({
  build: z.boolean(),
  approval: z.boolean(),
  failure: z.boolean(),
  browser: z.boolean(),
});
export type NotificationPrefs = z.infer<typeof NotificationPrefsSchema>;

export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  build: true,
  approval: true,
  failure: true,
  browser: false,
};

export const NOTIFICATION_PREFS_KEY = "delegate-notifications";
export const NOTIFICATIONS_SEEN_KEY = "delegate-notifications-seen";

const StoredPrefsSchema = z.object({
  build: z.boolean().catch(DEFAULT_NOTIFICATION_PREFS.build),
  approval: z.boolean().catch(DEFAULT_NOTIFICATION_PREFS.approval),
  failure: z.boolean().catch(DEFAULT_NOTIFICATION_PREFS.failure),
  browser: z.boolean().catch(DEFAULT_NOTIFICATION_PREFS.browser),
});

export function parseNotificationPrefs(raw: string | null): NotificationPrefs {
  if (raw === null) return DEFAULT_NOTIFICATION_PREFS;
  try {
    const parsed = StoredPrefsSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : DEFAULT_NOTIFICATION_PREFS;
  } catch {
    return DEFAULT_NOTIFICATION_PREFS;
  }
}

export function visibleNotifications(
  items: readonly AppNotification[],
  prefs: NotificationPrefs,
): AppNotification[] {
  return items.filter((item) => prefs[item.kind]);
}

export function unreadCount(items: readonly AppNotification[], seenAt: number): number {
  return items.filter((item) => item.kind === "approval" || Date.parse(item.at) > seenAt).length;
}

export const TITLE_PREFIX = /^\(\d+\) /;

export function titleWithCount(title: string, count: number): string {
  const base = title.replace(TITLE_PREFIX, "");
  return count > 0 ? `(${String(count)}) ${base}` : base;
}

export function freshForBrowser(
  items: readonly AppNotification[],
  announced: ReadonlySet<string>,
  since: number,
): AppNotification[] {
  return items.filter((item) => !announced.has(item.id) && Date.parse(item.at) > since);
}
