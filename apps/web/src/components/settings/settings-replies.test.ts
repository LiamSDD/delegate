import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ConnectionsOverviewSchema } from "@/lib/connections-schema";
import { connectionsOverview } from "@/server/connections-api";
import { type AppDatabase, createPgliteAppDatabase } from "@/server/db";
import { resolveGuest } from "@/server/session";
import { webhooksOverview } from "@/server/webhooks/settings-api";

import { removeConnectorWarning, revokeTokenWarning } from "./connections-panel";
import { WebhooksOverviewSchema } from "./webhooks/schemas";
import { deleteSkillWarning } from "./workspace-settings";

let app: AppDatabase;

beforeAll(async () => {
  app = await createPgliteAppDatabase();
});

afterAll(async () => {
  await app.close();
});

const connectionDeps = {
  connectors: () => ({
    production: false,
    box: null,
    open: () => Promise.reject(new Error("no network in this test")),
  }),
  github: () => null,
};

describe("settings replies match the schemas the pages parse them with", () => {
  it("Connections, with and without a workspace", async () => {
    const { session } = await resolveGuest(app, undefined, "s".repeat(32));
    for (const owner of [null, session])
      expect(
        ConnectionsOverviewSchema.safeParse(await connectionsOverview(app, owner, connectionDeps))
          .success,
      ).toBe(true);
  });

  it("Webhooks, with and without a workspace", async () => {
    const { session } = await resolveGuest(app, undefined, "s".repeat(32));
    for (const owner of [null, session]) {
      const parsed = WebhooksOverviewSchema.safeParse(
        JSON.parse(JSON.stringify(await webhooksOverview(app, owner))),
      );
      expect(parsed.success).toBe(true);
    }
  });
});

describe("destructive settings actions say what they break", () => {
  it("names the thing and the consequence", () => {
    expect(revokeTokenWarning({ name: "laptop" })).toMatch(
      /^Revoke laptop\? Every client using it.*stops working at once\. This cannot be undone\.$/,
    );
    expect(removeConnectorWarning({ name: "tickets" })).toMatch(/^Remove tickets\? Its tools/);
    expect(deleteSkillWarning({ name: "tone" })).toMatch(
      /^Delete \/tone\? .*This cannot be undone\.$/,
    );
  });
});
