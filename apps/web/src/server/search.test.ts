import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { WorkspaceSearchReplySchema } from "@/lib/workspace-search";

import { type AppDatabase, createPgliteAppDatabase } from "./db";
import { createRunRecord } from "./runs";
import { handleWorkspaceSearch } from "./search";
import { resolveGuest, signSession } from "./session";

const secret = "s".repeat(32);
const ENV = { NODE_ENV: "development", DELEGATE_STUDIO: "1" };
let app: AppDatabase;

beforeAll(async () => {
  app = await createPgliteAppDatabase();
});

afterAll(async () => {
  await app.close();
});

const deps = () => ({ app: () => Promise.resolve(app), secret: () => secret });

function search(query: string, cookie?: string): Request {
  return new Request(`http://localhost:3000/api/search?q=${encodeURIComponent(query)}`, {
    headers: cookie === undefined ? {} : { cookie },
  });
}

describe("workspace search", () => {
  it("finds this workspace's runs by their target and links to them", async () => {
    const { session } = await resolveGuest(app, undefined, secret);
    const other = await resolveGuest(app, undefined, secret);
    const { runId } = await createRunRecord(app, session, {
      missionId: "company-xray",
      input: { url: "https://bakery.example/" },
      execution: "simulated",
    });
    await createRunRecord(app, other.session, {
      missionId: "company-xray",
      input: { url: "https://bakery-rival.example/" },
      execution: "simulated",
    });
    const cookie = `delegate_session=${signSession(session, secret)}`;
    const response = await handleWorkspaceSearch(search("bakery", cookie), deps(), ENV);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const reply = WorkspaceSearchReplySchema.parse(await response.json());
    expect(reply.results).toEqual([
      expect.objectContaining({ kind: "run", id: runId, href: `/runs/${runId}` }),
    ]);

    const none = WorkspaceSearchReplySchema.parse(
      await (await handleWorkspaceSearch(search("nothing-like-this", cookie), deps(), ENV)).json(),
    );
    expect(none.results).toEqual([]);
  });

  it("lists recent items when nothing is typed", async () => {
    const { session } = await resolveGuest(app, undefined, secret);
    await createRunRecord(app, session, {
      missionId: "custom-goal",
      input: { goal: "Map where our docs contradict our pricing" },
      execution: "simulated",
    });
    const reply = WorkspaceSearchReplySchema.parse(
      await (
        await handleWorkspaceSearch(
          search("", `delegate_session=${signSession(session, secret)}`),
          deps(),
          ENV,
        )
      ).json(),
    );
    expect(reply.results.map((result) => result.kind)).toEqual(["run"]);
  });

  it("answers an empty list, and creates nothing, without a cookie", async () => {
    const response = await handleWorkspaceSearch(search("bakery"), deps(), ENV);
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(WorkspaceSearchReplySchema.parse(await response.json()).results).toEqual([]);
  });

  it("refuses an overlong query", async () => {
    const response = await handleWorkspaceSearch(search("x".repeat(121)), deps(), ENV);
    expect(response.status).toBe(400);
  });
});
