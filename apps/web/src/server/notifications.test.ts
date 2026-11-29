import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  type AppNotification,
  DEFAULT_NOTIFICATION_PREFS,
  freshForBrowser,
  NotificationsReplySchema,
  parseNotificationPrefs,
  titleWithCount,
  unreadCount,
  visibleNotifications,
} from "@/lib/notifications";

import { type AppDatabase, createPgliteAppDatabase } from "./db";
import { handleNotifications, workspaceNotifications } from "./notifications";
import { appendEvent, createRunRecord } from "./runs";
import { type GuestSession, resolveGuest, signSession } from "./session";

const secret = "s".repeat(32);
let app: AppDatabase;

beforeAll(async () => {
  app = await createPgliteAppDatabase();
});

afterAll(async () => {
  await app.close();
});

async function failedRun(session: GuestSession, code: string, url: string) {
  const { runId } = await createRunRecord(app, session, {
    missionId: "company-xray",
    input: { url },
    execution: "simulated",
  });
  await appendEvent(
    app,
    { runId, workspaceId: session.workspaceId, userId: session.userId },
    { type: "run.failed", payload: { error: { code, message: "The site did not answer." } } },
  );
  return runId;
}

describe("workspace notifications", () => {
  it("reports failed runs from the event log, leaves out runs the visitor stopped, and only this workspace's", async () => {
    const { session } = await resolveGuest(app, undefined, secret);
    const other = await resolveGuest(app, undefined, secret);
    const failed = await failedRun(session, "fetch_failed", "https://acme.example/");
    await failedRun(session, "cancelled", "https://stopped.example/");
    await failedRun(other.session, "fetch_failed", "https://elsewhere.example/");

    const items = await workspaceNotifications(app, session);
    expect(items).toEqual([
      expect.objectContaining({
        id: `failure:${failed}`,
        kind: "failure",
        title: "Company X-ray failed",
        href: `/runs/${failed}`,
      }),
    ]);
    expect(items[0]?.detail).toContain("acme.example");
  });

  it("answers over HTTP with no cookie and creates nothing", async () => {
    const response = await handleNotifications(
      new Request("http://localhost:3000/api/notifications"),
      { app: () => Promise.resolve(app), secret: () => secret },
    );
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(NotificationsReplySchema.parse(await response.json()).items).toEqual([]);
  });

  it("answers this workspace's items for its cookie", async () => {
    const { session } = await resolveGuest(app, undefined, secret);
    await failedRun(session, "model_unavailable", "https://beta.example/");
    const response = await handleNotifications(
      new Request("http://localhost:3000/api/notifications", {
        headers: { cookie: `delegate_session=${signSession(session, secret)}` },
      }),
      { app: () => Promise.resolve(app), secret: () => secret },
    );
    expect(NotificationsReplySchema.parse(await response.json()).items).toHaveLength(1);
  });
});

describe("notification preferences take effect", () => {
  const at = (minutes: number) => new Date(Date.UTC(2026, 10, 29, 12, minutes)).toISOString();
  const items: AppNotification[] = [
    { id: "a", kind: "approval", title: "Plan waiting", detail: "", href: "/runs/1", at: at(0) },
    {
      id: "b",
      kind: "build",
      title: "Built v2",
      detail: "",
      href: `/studio/${randomUUID()}`,
      at: at(5),
    },
    { id: "f", kind: "failure", title: "Failed", detail: "", href: "/runs/2", at: at(10) },
  ];

  it("hides the kinds switched off", () => {
    expect(
      visibleNotifications(items, { ...DEFAULT_NOTIFICATION_PREFS, failure: false }).map(
        (item) => item.id,
      ),
    ).toEqual(["a", "b"]);
  });

  it("counts what is new since the bell was read, and approvals while they wait", () => {
    expect(unreadCount(items, Date.parse(at(6)))).toBe(2);
    expect(unreadCount(items, Date.parse(at(30)))).toBe(1);
  });

  it("prefixes the tab title once and removes the prefix at zero", () => {
    expect(titleWithCount("Runs · Delegate", 2)).toBe("(2) Runs · Delegate");
    expect(titleWithCount("(2) Runs · Delegate", 3)).toBe("(3) Runs · Delegate");
    expect(titleWithCount("(3) Runs · Delegate", 0)).toBe("Runs · Delegate");
  });

  it("announces each item to the browser once, and nothing from before the tab opened", () => {
    expect(
      freshForBrowser(items, new Set(["a"]), Date.parse(at(4))).map((item) => item.id),
    ).toEqual(["b", "f"]);
  });

  it("falls back to the defaults for unreadable stored preferences", () => {
    expect(parseNotificationPrefs("not json")).toEqual(DEFAULT_NOTIFICATION_PREFS);
    expect(parseNotificationPrefs('{"failure":false}')).toEqual({
      ...DEFAULT_NOTIFICATION_PREFS,
      failure: false,
    });
    expect(DEFAULT_NOTIFICATION_PREFS.browser).toBe(false);
  });
});
