import { randomBytes } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { type AppDatabase, createPgliteAppDatabase } from "../../db";
import { createSecretBox } from "../../secrets";
import { dataHarness } from "./data-testing";
import { dataChangeListenerCount, onDataChange } from "./events";
import { dataApiRouteDeps } from "./route-deps";

let app: AppDatabase;
const box = createSecretBox(randomBytes(32));
const kept: Promise<void>[] = [];
const harness = dataHarness(() => app, box, {
  api: {
    keepAlive: (work) => {
      kept.push(work);
    },
  },
});

beforeAll(async () => {
  app = await createPgliteAppDatabase();
});

afterAll(async () => {
  await app.close();
});

describe("data changes from generated apps", () => {
  it("registers the workflow bridge on the Data API route itself", () => {
    const before = dataChangeListenerCount();
    const deps = dataApiRouteDeps();
    expect(deps.keepAlive).toBeTypeOf("function");
    expect(dataChangeListenerCount()).toBeGreaterThanOrEqual(Math.max(1, before));
  });

  it("hands every change dispatch to keepAlive so it finishes after the response", async () => {
    const who = await harness.owner();
    await harness.ownerCall(who, "POST", [], {
      name: "orders",
      columns: [{ name: "item", type: "text", required: true }],
    });
    const { secret } = await harness.createKey(who);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const seen: string[] = [];
    const stop = onDataChange(async (change) => {
      await gate;
      seen.push(`${change.table}:${change.op}`);
    });
    kept.length = 0;
    const response = await harness.api([who.projectId, "orders"], {
      method: "POST",
      token: secret,
      body: { item: "Tea" },
    });
    expect(response.status).toBe(201);
    expect(kept).toHaveLength(1);
    expect(seen).toEqual([]);
    release();
    await Promise.all(kept);
    expect(seen).toEqual(["orders:insert"]);
    stop();
  });
});
