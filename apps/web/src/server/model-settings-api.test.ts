import { randomBytes } from "node:crypto";

import { MODEL_EFFORT_LEVELS } from "@delegate/db";
import { EFFORT_LEVELS, loadProviderCatalog } from "@delegate/runtime";
import {
  MODEL_EFFORT_LEVELS as SDK_EFFORT_LEVELS,
  ModelSettingsRequestSchema,
  ModelsOverviewSchema,
} from "@delegate/sdk/contract";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  chooseModelBody,
  currentChoice,
  effortBody,
  freeModelsBody,
  PickerOverviewSchema,
} from "@/lib/model-picker";

import { type AppDatabase, createPgliteAppDatabase } from "./db";
import {
  handleDeleteCredential,
  handleModelsOverview,
  handleSaveCredential,
  handleSetRoles,
  handleTestCredential,
  type ModelSettingsDeps,
} from "./model-settings-api";
import { createSecretBox } from "./secrets";
import { resolveGuest, signSession } from "./session";
import { workspaceWithMember } from "./member-testing";

const ORIGIN = "http://localhost:3000";
const secret = "s".repeat(32);
const box = createSecretBox(randomBytes(32));
let app: AppDatabase;

beforeAll(async () => {
  app = await createPgliteAppDatabase();
});

afterAll(async () => {
  await app.close();
});

function deps(env: Record<string, string | undefined> = { DELEGATE_BYOK: "1" }): ModelSettingsDeps {
  return {
    api: { app: () => Promise.resolve(app), secret: () => secret, production: false },
    env,
    store: (database) => ({
      app: database,
      box,
      fetchImpl: () =>
        Promise.resolve(new Response(JSON.stringify({ data: [{ id: "gpt-6.2-astra" }] }))),
    }),
  };
}

async function cookieFor() {
  const { session } = await resolveGuest(app, undefined, secret);
  return { session, cookie: `delegate_session=${signSession(session, secret)}` };
}

const request = (path: string, method: string, cookie: string, body?: unknown) =>
  new Request(`${ORIGIN}${path}`, {
    method,
    headers: {
      origin: ORIGIN,
      host: "localhost:3000",
      cookie,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

const KEY = ["sk-proj-", "abcd1234"].join("");

const roles = (credentialId: string) => ({
  roles: { planner: [], worker: [{ credentialId, model: "gpt-6.2-astra" }], fast: [] },
  fallbackToFree: false,
  useFreeModels: false,
  runCapUsd: 2,
  monthCapUsd: 20,
  unpricedTokenCap: 300_000,
});

describe("model settings API", () => {
  it("404 while the flag is off", async () => {
    const { cookie } = await cookieFor();
    const off = { ...deps({ NODE_ENV: "production" }), flags: { byok: false } };
    expect(
      (await handleModelsOverview(request("/api/settings/models", "GET", cookie), off)).status,
    ).toBe(404);
    expect(
      (await handleSaveCredential(request("/api/settings/models", "POST", cookie, {}), off)).status,
    ).toBe(404);
  });

  it("save returns the summary and the check, never the key", async () => {
    const { cookie } = await cookieFor();
    const res = await handleSaveCredential(
      request("/api/settings/models", "POST", cookie, {
        providerId: "openai",
        label: "Work",
        values: { apiKey: KEY },
      }),
      deps(),
    );
    expect(res.status).toBe(201);
    const text = await res.text();
    expect(text).not.toContain(KEY);
    const body = JSON.parse(text) as {
      summary: { keyTail: string; id: string };
      check: { status: string };
    };
    expect(body.summary.keyTail).toBe("1234");
    expect(body.check.status).toBe("valid");
    const overview = await handleModelsOverview(
      request("/api/settings/models", "GET", cookie),
      deps(),
    );
    expect(await overview.text()).not.toContain(KEY);
  });

  it("sets roles and the free-models toggle, then tests and deletes the key", async () => {
    const { cookie } = await cookieFor();
    const saved = (await (
      await handleSaveCredential(
        request("/api/settings/models", "POST", cookie, {
          providerId: "openai",
          label: "Work",
          values: { apiKey: KEY },
        }),
        deps(),
      )
    ).json()) as { summary: { id: string } };
    const id = saved.summary.id;
    const set = await handleSetRoles(
      request("/api/settings/models/roles", "PUT", cookie, { ...roles(id), useFreeModels: true }),
      deps(),
    );
    expect(set.status).toBe(200);
    expect(await set.json()).toMatchObject({
      roles: { worker: [{ credentialId: id, model: "gpt-6.2-astra" }] },
      settings: { useFreeModels: true, runCapUsd: 2, monthCapUsd: 20, monthSpentUsd: 0 },
    });
    const tested = await handleTestCredential(
      request(`/api/settings/models/${id}/test`, "POST", cookie),
      id,
      deps(),
    );
    expect(await tested.json()).toMatchObject({ check: { status: "valid" } });
    const deleted = await handleDeleteCredential(
      request(`/api/settings/models/${id}`, "DELETE", cookie),
      id,
      deps(),
    );
    expect(deleted.status).toBe(200);
  });

  it("a role pointing at another workspace's credential is refused", async () => {
    const a = await cookieFor();
    const b = await cookieFor();
    const saved = (await (
      await handleSaveCredential(
        request("/api/settings/models", "POST", a.cookie, {
          providerId: "openai",
          label: "A",
          values: { apiKey: KEY },
        }),
        deps(),
      )
    ).json()) as { summary: { id: string } };
    const res = await handleSetRoles(
      request("/api/settings/models/roles", "PUT", b.cookie, roles(saved.summary.id)),
      deps(),
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { message: "Unknown credential." } });
  });

  it("caps are validated", async () => {
    const { cookie } = await cookieFor();
    const id = "11111111-1111-4111-8111-111111111111";
    const zero = await handleSetRoles(
      request("/api/settings/models/roles", "PUT", cookie, { ...roles(id), runCapUsd: 0 }),
      deps(),
    );
    expect(zero.status).toBe(400);
    expect(JSON.stringify(await zero.json())).toContain("runCapUsd");
    const inverted = await handleSetRoles(
      request("/api/settings/models/roles", "PUT", cookie, {
        ...roles(id),
        runCapUsd: 50,
        monthCapUsd: 10,
      }),
      deps(),
    );
    expect(JSON.stringify(await inverted.json())).toContain(
      "The run cap cannot be above the month cap.",
    );
  });

  it("refuses cross-origin writes and unknown fields", async () => {
    const { cookie } = await cookieFor();
    const cross = new Request(`${ORIGIN}/api/settings/models`, {
      method: "POST",
      headers: {
        origin: "https://evil.example",
        host: "localhost:3000",
        cookie,
        "content-type": "application/json",
      },
      body: "{}",
    });
    expect((await handleSaveCredential(cross, deps())).status).toBe(403);
    const unknown = await handleSaveCredential(
      request("/api/settings/models", "POST", cookie, {
        providerId: "openai",
        label: "x",
        values: { password: "p" },
      }),
      deps(),
    );
    expect(unknown.status).toBe(400);
  });

  it("answers a viewer's writes with 403, not a server error", async () => {
    const { database, owner, member: viewer } = await workspaceWithMember("viewer");
    try {
      const using: ModelSettingsDeps = {
        ...deps(),
        api: { app: () => Promise.resolve(database), secret: () => secret, production: false },
      };
      const ownerCookie = `delegate_session=${signSession(owner, secret)}`;
      const viewerCookie = `delegate_session=${signSession(viewer, secret)}`;
      const saved = (await (
        await handleSaveCredential(
          request("/api/settings/models", "POST", ownerCookie, {
            providerId: "openai",
            label: "Owner",
            values: { apiKey: KEY },
          }),
          using,
        )
      ).json()) as { summary: { id: string } };
      const id = saved.summary.id;
      const attempts = [
        await handleSaveCredential(
          request("/api/settings/models", "POST", viewerCookie, {
            providerId: "openai",
            label: "Viewer",
            values: { apiKey: KEY },
          }),
          using,
        ),
        await handleSetRoles(
          request("/api/settings/models/roles", "PUT", viewerCookie, roles(id)),
          using,
        ),
        await handleTestCredential(
          request(`/api/settings/models/${id}/test`, "POST", viewerCookie),
          id,
          using,
        ),
        await handleDeleteCredential(
          request(`/api/settings/models/${id}`, "DELETE", viewerCookie),
          id,
          using,
        ),
      ];
      expect(attempts.map((response) => response.status)).toEqual([403, 403, 403, 403]);
      expect(await attempts[1]?.json()).toMatchObject({
        error: { code: "forbidden", message: "Your role cannot change model keys." },
      });
    } finally {
      await database.close();
    }
  });
});

describe("effort in the model settings route", () => {
  const save = async (cookie: string) =>
    (
      (await (
        await handleSaveCredential(
          request("/api/settings/models", "POST", cookie, {
            providerId: "openai",
            label: "Work",
            values: { apiKey: KEY },
          }),
          deps(),
        )
      ).json()) as { summary: { id: string } }
    ).summary.id;

  const everyRole = (credentialId: string, effort?: string | null) => {
    const entry = {
      credentialId,
      model: "gpt-6.2-astra",
      ...(effort === undefined ? {} : { effort }),
    };
    return { ...roles(credentialId), roles: { planner: [entry], worker: [entry], fast: [entry] } };
  };

  it("one PUT sets the model and its effort for every role, and returns them", async () => {
    const { cookie } = await cookieFor();
    const id = await save(cookie);
    const set = await handleSetRoles(
      request("/api/settings/models/roles", "PUT", cookie, everyRole(id, "high")),
      deps(),
    );
    expect(set.status).toBe(200);
    const entry = { credentialId: id, model: "gpt-6.2-astra", effort: "high" };
    expect(await set.json()).toMatchObject({
      roles: { planner: [entry], worker: [entry], fast: [entry] },
      settings: { useFreeModels: false },
    });
    const cleared = await handleSetRoles(
      request("/api/settings/models/roles", "PUT", cookie, everyRole(id)),
      deps(),
    );
    expect(await cleared.json()).toMatchObject({
      roles: { worker: [{ credentialId: id, model: "gpt-6.2-astra", effort: null }] },
    });
  });

  it("refuses an effort the model does not take and a level that does not exist", async () => {
    const { cookie } = await cookieFor();
    const id = await save(cookie);
    const max = await handleSetRoles(
      request("/api/settings/models/roles", "PUT", cookie, everyRole(id, "max")),
      deps(),
    );
    expect(max.status).toBe(400);
    expect(await max.json()).toMatchObject({
      error: { message: "GPT-6.2 Astra does not take the Max effort level." },
    });
    const turbo = await handleSetRoles(
      request("/api/settings/models/roles", "PUT", cookie, everyRole(id, "turbo")),
      deps(),
    );
    expect(turbo.status).toBe(400);
    expect(JSON.stringify(await turbo.json())).toContain("effort");
  });

  it("a free-models PUT built from the overview keeps each model's context window and tools switch", async () => {
    const { cookie } = await cookieFor();
    const id = await save(cookie);
    const tuned = {
      credentialId: id,
      model: "my-tuned-model",
      contextWindow: 32_000,
      supportsTools: false,
    };
    const put = async (body: unknown) => {
      const res = await handleSetRoles(
        request("/api/settings/models/roles", "PUT", cookie, body),
        deps(),
      );
      expect(res.status).toBe(200);
      return PickerOverviewSchema.parse(await res.json());
    };
    const saved = await put({
      ...roles(id),
      roles: { planner: [], worker: [tuned], fast: [] },
    });
    expect(saved.roles.worker).toEqual([{ ...tuned, effort: null }]);

    const free = await put(freeModelsBody(saved));
    expect(free.settings?.useFreeModels).toBe(true);
    expect(free.roles.worker).toEqual([{ ...tuned, effort: null }]);

    const catalog = loadProviderCatalog();
    const back = await put(
      chooseModelBody(free, catalog, { credentialId: id, model: tuned.model }),
    );
    for (const role of ["planner", "worker", "fast"] as const)
      expect(back.roles[role]).toEqual([{ ...tuned, effort: null }]);

    const low = await put(effortBody(back, currentChoice(back, catalog), "low"));
    expect(low.roles.fast).toEqual([{ ...tuned, effort: "low" }]);

    const other = await put(
      chooseModelBody(low, catalog, { credentialId: id, model: "gpt-6.2-astra" }),
    );
    expect(other.roles.worker).toEqual([
      {
        credentialId: id,
        model: "gpt-6.2-astra",
        effort: "low",
        contextWindow: null,
        supportsTools: true,
      },
    ]);
  });

  it("an SDK client can send the overview's roles straight back without losing either field", async () => {
    const { cookie } = await cookieFor();
    const id = await save(cookie);
    const tuned = { credentialId: id, model: "m", contextWindow: 32_000, supportsTools: false };
    const plain = { credentialId: id, model: "gpt-6.2-astra" };
    const first = await handleSetRoles(
      request("/api/settings/models/roles", "PUT", cookie, {
        ...roles(id),
        roles: { planner: [plain], worker: [tuned], fast: [] },
      }),
      deps(),
    );
    const overview = ModelsOverviewSchema.parse(await first.json());
    const body = ModelSettingsRequestSchema.parse({
      ...roles(id),
      roles: overview.roles,
      useFreeModels: true,
    });
    const again = ModelsOverviewSchema.parse(
      await (
        await handleSetRoles(request("/api/settings/models/roles", "PUT", cookie, body), deps())
      ).json(),
    );
    expect(again.roles).toEqual(overview.roles);
    expect(again.roles.worker[0]).toMatchObject({ contextWindow: 32_000, supportsTools: false });
    expect(again.roles.planner[0]).toMatchObject({ contextWindow: null, supportsTools: true });
  });

  it("the runtime, the database and the SDK list the same effort levels", () => {
    expect([...MODEL_EFFORT_LEVELS]).toEqual([...EFFORT_LEVELS]);
    expect([...SDK_EFFORT_LEVELS]).toEqual([...EFFORT_LEVELS]);
  });
});
