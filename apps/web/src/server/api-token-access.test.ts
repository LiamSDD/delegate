import type { DelegateBackend } from "@delegate/mcp-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ConnectionsOverviewSchema, CreatedTokenSchema } from "@/lib/connections-schema";

import type { ApiDeps } from "./api";
import {
  authenticateBearer,
  createApiToken,
  DEFAULT_TOKEN_LIFETIME_DAYS,
  listApiTokens,
  READ_ONLY_SCOPE,
} from "./api-tokens";
import {
  type ConnectionsDeps,
  handleConnectionsOverview,
  handleCreateToken,
} from "./connections-api";
import { type AppDatabase, createPgliteAppDatabase } from "./db";
import { scopedBackend } from "./mcp-endpoint";
import { createRunRegistry } from "./run-registry";
import { createRateLimiter, resolveGuest, signSession } from "./session";

const ORIGIN = "http://localhost:3000";
const secret = "s".repeat(32);
let app: AppDatabase;

beforeAll(async () => {
  app = await createPgliteAppDatabase();
});

afterAll(async () => {
  await app.close();
});

function deps(): ConnectionsDeps {
  const api: ApiDeps = {
    app: () => Promise.resolve(app),
    secret: () => secret,
    guestLimiter: createRateLimiter({ limit: 50, windowMs: 3_600_000 }),
    ipLimiter: createRateLimiter({ limit: 50, windowMs: 3_600_000 }),
    registry: createRunRegistry(),
    runner: () => {
      throw new Error("not used");
    },
    schedule: () => undefined,
    production: false,
  };
  return {
    api,
    connectors: () => ({
      production: false,
      box: null,
      open: () => Promise.reject(new Error("no network in this test")),
    }),
    github: () => null,
    fetch,
  };
}

function bearer(token: string, method: string): Request {
  return new Request(`${ORIGIN}/api/v1/runs`, {
    method,
    headers: { authorization: `Bearer ${token}` },
  });
}

describe("API token lifetimes", () => {
  it("gives every new token an expiry, 90 days unless another is chosen", async () => {
    const { session } = await resolveGuest(app, undefined, secret);
    const now = new Date("2026-11-29T12:00:00Z");
    const standard = await createApiToken(app, session, "laptop", { now });
    expect(DEFAULT_TOKEN_LIFETIME_DAYS).toBe(90);
    expect(standard.listing.expiresAt).toBe("2027-02-27T12:00:00.000Z");
    const short = await createApiToken(app, session, "ci", { now, lifetimeDays: 7 });
    expect(short.listing.expiresAt).toBe("2026-12-06T12:00:00.000Z");
  });

  it("stops working once it expires, and leaves the list", async () => {
    const { session } = await resolveGuest(app, undefined, secret);
    const live = await createApiToken(app, session, "laptop");
    expect(await authenticateBearer(app, bearer(live.token, "GET"))).not.toBeNull();
    const lapsed = await createApiToken(app, session, "old laptop", {
      now: new Date(Date.now() - 8 * 86_400_000),
      lifetimeDays: 7,
    });
    expect(await authenticateBearer(app, bearer(lapsed.token, "GET"))).toBeNull();
    expect((await listApiTokens(app, session)).map((token) => token.name)).toEqual(["laptop"]);
  });

  it("creates a token over the settings API with the chosen expiry and access", async () => {
    const { session } = await resolveGuest(app, undefined, secret);
    const cookie = `delegate_session=${signSession(session, secret)}`;
    const response = await handleCreateToken(
      new Request(`${ORIGIN}/api/settings/tokens`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: ORIGIN,
          host: "localhost:3000",
          cookie,
        },
        body: JSON.stringify({ name: "dashboard", lifetimeDays: 30, access: "read" }),
      }),
      deps(),
    );
    expect(response.status).toBe(201);
    const created = CreatedTokenSchema.parse(await response.json());
    expect(created.listing.access).toBe("read");
    const days = (Date.parse(created.listing.expiresAt ?? "") - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThanOrEqual(30);

    const overview = await handleConnectionsOverview(
      new Request(`${ORIGIN}/api/settings/connections`, { headers: { cookie } }),
      deps(),
    );
    const parsed = ConnectionsOverviewSchema.parse(await overview.json());
    expect(parsed.tokens.map((token) => [token.name, token.access])).toEqual([
      ["dashboard", "read"],
    ]);
  });

  it("refuses a lifetime that is not offered", async () => {
    const { session } = await resolveGuest(app, undefined, secret);
    const response = await handleCreateToken(
      new Request(`${ORIGIN}/api/settings/tokens`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: ORIGIN,
          host: "localhost:3000",
          cookie: `delegate_session=${signSession(session, secret)}`,
        },
        body: JSON.stringify({ name: "forever", lifetimeDays: 3650 }),
      }),
      deps(),
    );
    expect(response.status).toBe(400);
  });
});

describe("read-only API tokens", () => {
  it("authenticate reads and refuse every request that changes something", async () => {
    const { session } = await resolveGuest(app, undefined, secret);
    const { token } = await createApiToken(app, session, "dashboard", { access: "read" });
    const read = await authenticateBearer(app, bearer(token, "GET"));
    expect(read?.scopes).toEqual([READ_ONLY_SCOPE]);
    for (const method of ["POST", "PUT", "PATCH", "DELETE"])
      expect(await authenticateBearer(app, bearer(token, method))).toBeNull();
    expect(
      await authenticateBearer(app, bearer(token, "POST"), { checksScopes: true }),
    ).not.toBeNull();
  });

  it("read every run over MCP but cannot start, decide or cancel one", async () => {
    const run = { id: "r1", mission: "company-xray" };
    const calls: string[] = [];
    const backend = {
      runUrl: (id: string) => `${ORIGIN}/runs/${id}`,
      startMission: () => {
        calls.push("start");
        return Promise.resolve(run);
      },
      startAutopilot: () => Promise.resolve(run),
      decidePlan: () => Promise.resolve(run),
      getRun: () => Promise.resolve(run),
      listRuns: () => Promise.resolve([run]),
      getArtifact: () => Promise.resolve(null),
      cancelRun: () => {
        calls.push("cancel");
        return Promise.resolve(run);
      },
    } as unknown as DelegateBackend;
    const scoped = scopedBackend(backend, {
      userId: "u",
      workspaceId: "w",
      tokenId: "t",
      scopes: [READ_ONLY_SCOPE],
    });
    expect(await scoped.getRun("r1")).toEqual(run);
    expect(await scoped.listRuns(10)).toEqual([run]);
    await expect(
      scoped.startMission({ missionId: "company-xray", input: { url: "https://a.test" } }),
    ).rejects.toThrow(/read-only/);
    await expect(scoped.cancelRun?.("r1")).rejects.toThrow(/read-only/);
    expect(calls).toEqual([]);
  });
});
