import { randomBytes } from "node:crypto";

import { previewEnvValue } from "@delegate/studio";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { type AppDatabase, createPgliteAppDatabase } from "../../db";
import { createSecretBox } from "../../secrets";
import {
  dataClient,
  MISSING_DATA_ENV,
} from "../../../../../../templates/studio/next-fullstack/lib/delegate-data";
import { STUDIO_ON } from "../testing";
import { uploadLimit } from "./app-api";
import { dataHarness } from "./data-testing";
import { projectEnv } from "./secrets";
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

describe("upload limit", () => {
  it("reports and enforces the platform's smaller body limit on Vercel", async () => {
    const vercel = dataHarness(() => app, box, { env: { ...STUDIO_ON, VERCEL: "1" } });
    expect(uploadLimit({})).toBe(5_242_880);
    expect(uploadLimit({ VERCEL: "1" })).toBe(4_194_304);
    const who = await vercel.owner();
    expect((await vercel.ownerCall(who, "POST", ["_buckets"], { name: "photos" })).status).toBe(
      201,
    );
    const overview = await vercel.ownerCall(who, "GET", ["_buckets"]);
    expect(await overview.json()).toMatchObject({ usage: { fileLimit: 4_194_304 } });
    const refused = await vercel.ownerCall(
      who,
      "POST",
      ["_buckets", "photos", "files"],
      undefined,
      {
        query: "?name=big.bin",
        raw: new Uint8Array(4_194_305),
        type: "application/octet-stream",
      },
    );
    expect(refused.status).toBe(413);
    expect(await refused.json()).toMatchObject({
      error: { code: "too_large", message: "A file is at most 4 MB." },
    });
  });
});

describe("revoking the key saved for builds", () => {
  it("removes DELEGATE_DATA_KEY from the project's build variables", async () => {
    const who = await harness.owner();
    const first = await harness.createKey(who, { name: "first", saveForBuilds: true });
    const second = await harness.createKey(who, { name: "second", saveForBuilds: false });
    const overview: unknown = await (await harness.ownerCall(who, "GET", [])).json();
    expect(overview).toMatchObject({ buildsKeyPrefix: first.secret.slice(0, 12) });
    const other = await harness.ownerCall(who, "DELETE", ["_keys", second.id]);
    expect(await other.json()).toEqual({ revoked: second.id, removedFromBuilds: false });
    const env = await projectEnv(who.projectId, { app, userId: who.session.userId, box });
    expect(env.DELEGATE_DATA_KEY).toBe(first.secret);
    const revoked = await harness.ownerCall(who, "DELETE", ["_keys", first.id]);
    expect(await revoked.json()).toEqual({ revoked: first.id, removedFromBuilds: true });
    const after = await projectEnv(who.projectId, { app, userId: who.session.userId, box });
    expect(after.DELEGATE_DATA_KEY).toBeUndefined();
    expect(await (await harness.ownerCall(who, "GET", [])).json()).toMatchObject({
      buildsKeyPrefix: null,
    });
  });
});

describe("generated app data client", () => {
  it("refuses to keep production data in memory when the data key is missing", () => {
    expect(() => dataClient({ NODE_ENV: "production" })).toThrow(MISSING_DATA_ENV);
    expect(() =>
      dataClient({ NODE_ENV: "production", DELEGATE_DATA_URL: "https://x.example/api/data/v1/p" }),
    ).toThrow(MISSING_DATA_ENV);
    const preview = dataClient({
      NODE_ENV: "production",
      DELEGATE_DATA_URL: previewEnvValue("DELEGATE_DATA_URL", "1"),
      DELEGATE_DATA_KEY: previewEnvValue("DELEGATE_DATA_KEY", "1"),
    });
    expect(preview).toBe(dataClient({ NODE_ENV: "development" }));
  });
});
