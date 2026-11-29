import { studioProjects, withTenant } from "@delegate/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { type AppDatabase, createPgliteAppDatabase } from "./db";
import { appendEvent, createRunRecord } from "./runs";
import { listRunPage, parseRunPageQuery } from "./runs-page";
import { createGuest, type GuestSession } from "./session";

let app: AppDatabase;
let guest: GuestSession;
let stranger: GuestSession;
let projectId: string;
const ids: Record<string, string> = {};

beforeAll(async () => {
  app = await createPgliteAppDatabase();
  guest = await createGuest(app);
  stranger = await createGuest(app);
  const [project] = await withTenant(app.db, guest.userId, (tx) =>
    tx
      .insert(studioProjects)
      .values({
        workspaceId: guest.workspaceId,
        createdBy: guest.userId,
        name: "Bakery site",
        archetype: "landing",
      })
      .returning(),
  );
  if (project === undefined) throw new Error("seed failed");
  projectId = project.id;
  const start = async (key: string, missionId: string, input: Record<string, unknown>) => {
    const { runId } = await createRunRecord(app, guest, { missionId, input, execution: "live" });
    ids[key] = runId;
    return runId;
  };
  const ctx = (runId: string) => ({
    runId,
    workspaceId: guest.workspaceId,
    userId: guest.userId,
  });
  await start("xray", "company-xray", { url: "https://www.plausible.io/" });
  const studio = await start("studio", "studio", {
    mode: "change",
    projectId,
    parentVersionId: "1d0c3f0e-1c1a-4b5e-9a39-0b7a7d1d2c11",
    request: "Add a contact form",
  });
  await appendEvent(app, ctx(studio), {
    type: "run.failed",
    payload: { error: { code: "cancelled", message: "cancelled by user" } },
  });
  const broken = await start("broken", "company-xray", { url: "https://broken.example/" });
  await appendEvent(app, ctx(broken), {
    type: "run.failed",
    payload: { error: { code: "internal_error", message: "boom" } },
  });
  await start("agent", "custom-agent", {
    agentId: "9f1c1d8e-4b5a-4c2e-8d7f-1a2b3c4d5e6f",
    message: "Are you open on Sunday?",
  });
});

afterAll(async () => {
  await app.close();
});

const list = (raw: Record<string, string>, pageSize?: number) =>
  listRunPage(app, guest, parseRunPageQuery(raw), pageSize === undefined ? {} : { pageSize });

describe("runs page", () => {
  it("names Studio runs by project and request, and shows a stopped run as stopped", async () => {
    const page = await list({});
    const studio = page.items.find((item) => item.id === ids.studio);
    expect(studio?.name).toEqual({ title: "Bakery site", detail: "Add a contact form" });
    expect(studio?.outcome).toBe("cancelled");
    expect(page.items.find((item) => item.id === ids.agent)?.name.title).toBe(
      "Are you open on Sunday?",
    );
  });

  it("filters by status, telling stopped runs apart from failures", async () => {
    expect((await list({ status: "stopped" })).items.map((item) => item.id)).toEqual([ids.studio]);
    expect((await list({ status: "failed" })).items.map((item) => item.id)).toEqual([ids.broken]);
    expect((await list({ status: "active" })).items.map((item) => item.id)).toEqual([
      ids.agent,
      ids.xray,
    ]);
  });

  it("filters by kind and searches names, requests and messages", async () => {
    expect((await list({ kind: "studio" })).items.map((item) => item.id)).toEqual([ids.studio]);
    expect((await list({ kind: "agent" })).items.map((item) => item.id)).toEqual([ids.agent]);
    expect((await list({ q: "bakery" })).items.map((item) => item.id)).toEqual([ids.studio]);
    expect((await list({ q: "sunday" })).items.map((item) => item.id)).toEqual([ids.agent]);
    expect((await list({ q: "plausible" })).items.map((item) => item.id)).toEqual([ids.xray]);
    expect((await list({ q: "100%_" })).items).toEqual([]);
  });

  it("pages with a cursor and ignores filters it cannot read", async () => {
    const first = await list({ status: "nonsense", since: "7d" }, 3);
    expect(first.items).toHaveLength(3);
    expect(first.nextCursor).not.toBeNull();
    const second = await list({ before: first.nextCursor ?? "" }, 3);
    expect(second.items.map((item) => item.id)).toEqual([ids.xray]);
    expect(second.nextCursor).toBeNull();
  });

  it("shows nothing from another workspace", async () => {
    const theirs = await listRunPage(app, stranger, parseRunPageQuery({}));
    expect(theirs.items).toEqual([]);
  });
});
