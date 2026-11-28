import { randomBytes } from "node:crypto";

import { modelCredentials, modelRoleAssignments, modelSettings, withTenant } from "@delegate/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { type AppDatabase, createPgliteAppDatabase } from "./db";
import {
  assignRoleModels,
  deleteCredential,
  listCredentials,
  loadRunCredentials,
  loadSandboxCredential,
  MAX_CREDENTIALS,
  ModelCredentialError,
  modelsOverview,
  saveCredential,
  saveModelSettings,
  testCredential,
  type StoreDeps,
} from "./model-credentials";
import { createSecretBox, MODEL_KEYS_ENCRYPTION_MISSING_MESSAGE } from "./secrets";
import { resolveGuest } from "./session";
import { workspaceWithMember } from "./member-testing";

const secret = "s".repeat(32);
let app: AppDatabase;

beforeAll(async () => {
  app = await createPgliteAppDatabase();
});

afterAll(async () => {
  await app.close();
});

const guest = async () => (await resolveGuest(app, undefined, secret)).session;
const key = (...parts: string[]) => parts.join("");

function opened<T extends object>(value: T | { unavailable: string } | null): T | null {
  return value !== null && !("unavailable" in value) ? value : null;
}

const modelsResponse = () =>
  Promise.resolve(
    new Response(JSON.stringify({ data: [{ id: "gpt-6.2-astra" }, { id: "gpt-6-luna" }] })),
  );

function deps(overrides: Partial<StoreDeps> = {}): StoreDeps {
  return {
    app,
    box: createSecretBox(randomBytes(32)),
    fetchImpl: modelsResponse,
    now: () => new Date("2026-11-28T10:00:00Z"),
    ...overrides,
  };
}

const SETTINGS = {
  fallbackToFree: false,
  useFreeModels: false,
  runCapUsd: 2,
  monthCapUsd: 20,
  unpricedTokenCap: 300_000,
};

async function storedRow(userId: string, id: string) {
  const [row] = await withTenant(app.db, userId, (tx) =>
    tx.select().from(modelCredentials).where(eq(modelCredentials.id, id)),
  );
  if (row === undefined) throw new Error("no row");
  return row;
}

describe("model credential store", () => {
  it("saves a normalised key and never returns it", async () => {
    const session = await guest();
    const store = deps();
    const raw = key("sk-proj-", "abcd1234");
    const { summary, check } = await saveCredential(store, {
      workspaceId: session.workspaceId,
      actorId: session.userId,
      providerId: "openai",
      label: "Work",
      values: { apiKey: `  Bearer ${raw} \n` },
    });
    expect(summary.keyTail).toBe("1234");
    expect(summary.fieldNames).toEqual(["apiKey"]);
    expect(summary.lastStatus).toBe("valid");
    expect(check.models).toContain("gpt-6.2-astra");
    const listed = await listCredentials(store, session);
    expect(listed.map((row) => row.id)).toEqual([summary.id]);
    expect(JSON.stringify(listed)).not.toContain(raw);
    const row = await storedRow(session.userId, summary.id);
    expect(row.ciphertext.startsWith("v1.")).toBe(true);
    expect(row.ciphertext).not.toContain(raw);
    expect(JSON.parse(store.box?.open(row.ciphertext, row.id) ?? "{}")).toEqual({ apiKey: raw });
  });

  it("rejects an unknown provider, a missing field and an unknown field", async () => {
    const session = await guest();
    const base = { workspaceId: session.workspaceId, actorId: session.userId, label: "X" };
    await expect(
      saveCredential(deps(), { ...base, providerId: "nope", values: { apiKey: "k" } }),
    ).rejects.toThrow(/Unknown provider/);
    await expect(
      saveCredential(deps(), { ...base, providerId: "azure-openai", values: { apiKey: "k" } }),
    ).rejects.toMatchObject({ code: "needs_field" });
    await expect(
      saveCredential(deps(), {
        ...base,
        providerId: "openai",
        values: { apiKey: "k", password: "p" },
      }),
    ).rejects.toMatchObject({ code: "invalid_field" });
    let calls = 0;
    await expect(
      saveCredential(
        deps({
          fetchImpl: () => {
            calls += 1;
            return modelsResponse();
          },
        }),
        {
          ...base,
          providerId: "bedrock",
          values: { region: "us-east-1.evil.example", apiKey: "k" },
        },
      ),
    ).rejects.toMatchObject({ code: "needs_field", message: "Region must look like us-east-1." });
    expect(calls).toBe(0);
  });

  it("refuses to save without DELEGATE_ENCRYPTION_KEY", async () => {
    const session = await guest();
    await expect(
      saveCredential(deps({ box: null }), {
        workspaceId: session.workspaceId,
        actorId: session.userId,
        providerId: "openai",
        label: "Work",
        values: { apiKey: "k" },
      }),
    ).rejects.toThrow(MODEL_KEYS_ENCRYPTION_MISSING_MESSAGE);
  });

  it("loads assigned credentials for a run with caps and catalogue prices", async () => {
    const session = await guest();
    const store = deps();
    const anthropicKey = key("sk-ant-api03-", "x".repeat(12));
    const { summary } = await saveCredential(store, {
      workspaceId: session.workspaceId,
      actorId: session.userId,
      providerId: "anthropic",
      label: "Claude",
      values: { apiKey: anthropicKey },
    });
    expect(await loadRunCredentials(store, session, store.now?.() ?? new Date())).toBeNull();
    await assignRoleModels(store, session, {
      planner: [{ credentialId: summary.id, model: "claude-opus-5-5" }],
      worker: [{ credentialId: summary.id, model: "claude-sonnet-5-5" }],
      fast: [],
    });
    const byok = opened(await loadRunCredentials(store, session, new Date("2026-11-28T10:00:00Z")));
    expect(byok?.credentials).toEqual([
      { credentialId: summary.id, providerId: "anthropic", values: { apiKey: anthropicKey } },
    ]);
    expect(byok?.roles.planner[0]).toMatchObject({
      model: "claude-opus-5-5",
      contextWindow: 1_000_000,
      price: { inputUsdPerMTok: 4, outputUsdPerMTok: 20 },
    });
    expect(byok?.roles.fast).toEqual(byok?.roles.worker);
    expect(byok?.fallbackToFree).toBe(false);
    await withTenant(app.db, session.userId, (tx) =>
      tx.insert(modelSettings).values({ workspaceId: session.workspaceId, useFreeModels: true }),
    );
    expect(await loadRunCredentials(store, session, new Date("2026-11-28T10:00:00Z"))).toBeNull();
    await withTenant(app.db, session.userId, (tx) =>
      tx
        .update(modelSettings)
        .set({ useFreeModels: false })
        .where(eq(modelSettings.workspaceId, session.workspaceId)),
    );
    expect(byok?.caps).toEqual({
      runMicroUsd: 2_000_000,
      monthRemainingMicroUsd: 20_000_000,
      unpricedTokens: 300_000,
    });
  });

  it("stores an effort per assignment, carries it into a run and refuses one the model lacks", async () => {
    const session = await guest();
    const store = deps();
    const { summary } = await saveCredential(store, {
      workspaceId: session.workspaceId,
      actorId: session.userId,
      providerId: "anthropic",
      label: "Claude",
      values: { apiKey: key("sk-ant-api03-", "y".repeat(12)) },
    });
    await assignRoleModels(store, session, {
      planner: [{ credentialId: summary.id, model: "claude-opus-5-5", effort: "xhigh" }],
      worker: [{ credentialId: summary.id, model: "claude-opus-5-5", effort: null }],
      fast: [{ credentialId: summary.id, model: "claude-haiku-5-5" }],
    });
    const byok = opened(await loadRunCredentials(store, session, new Date("2026-11-28T10:00:00Z")));
    expect(byok?.roles.planner[0]?.effort).toBe("xhigh");
    expect(byok?.roles.worker[0]).not.toHaveProperty("effort");
    expect(byok?.roles.fast[0]).not.toHaveProperty("effort");
    const overview = await modelsOverview(store, session, new Date("2026-11-28T10:00:00Z"));
    expect(overview.roles.planner).toEqual([
      {
        credentialId: summary.id,
        model: "claude-opus-5-5",
        effort: "xhigh",
        contextWindow: null,
        supportsTools: true,
      },
    ]);
    expect(overview.roles.worker[0]?.effort).toBeNull();
    const openai = await saveCredential(store, {
      workspaceId: session.workspaceId,
      actorId: session.userId,
      providerId: "openai",
      label: "GPT",
      values: { apiKey: key("sk-proj-", "z".repeat(12)) },
    });
    const refused = assignRoleModels(store, session, {
      planner: [],
      worker: [{ credentialId: openai.summary.id, model: "gpt-6.2-astra", effort: "max" }],
      fast: [],
    });
    await expect(refused).rejects.toBeInstanceOf(ModelCredentialError);
    await expect(refused).rejects.toThrow("GPT-6.2 Astra does not take the Max effort level.");
    expect((await modelsOverview(store, session, new Date())).roles.planner[0]?.effort).toBe(
      "xhigh",
    );
  });

  it("ciphertext cannot be opened under another row id", async () => {
    const session = await guest();
    const store = deps();
    const first = await saveCredential(store, {
      workspaceId: session.workspaceId,
      actorId: session.userId,
      providerId: "openai",
      label: "A",
      values: { apiKey: "key-a" },
    });
    const second = await saveCredential(store, {
      workspaceId: session.workspaceId,
      actorId: session.userId,
      providerId: "openai",
      label: "B",
      values: { apiKey: "key-b" },
    });
    const a = await storedRow(session.userId, first.summary.id);
    await withTenant(app.db, session.userId, (tx) =>
      tx
        .update(modelCredentials)
        .set({ ciphertext: a.ciphertext })
        .where(eq(modelCredentials.id, second.summary.id)),
    );
    await assignRoleModels(store, session, {
      planner: [],
      worker: [{ credentialId: second.summary.id, model: "gpt-6.2-astra" }],
      fast: [],
    });
    expect(await loadRunCredentials(store, session, new Date("2026-11-28T10:00:00Z"))).toEqual({
      unavailable: "Your OpenAI key could not be opened. Add it again in Settings → Models.",
    });
  });

  it("expired credentials are not loaded", async () => {
    const session = await guest();
    const store = deps();
    const { summary } = await saveCredential(store, {
      workspaceId: session.workspaceId,
      actorId: session.userId,
      providerId: "openai",
      label: "A",
      values: { apiKey: "key-a" },
    });
    await assignRoleModels(store, session, {
      planner: [],
      worker: [{ credentialId: summary.id, model: "gpt-6.2-astra" }],
      fast: [],
    });
    expect(await loadRunCredentials(store, session, new Date("2027-06-01T00:00:00Z"))).toEqual({
      unavailable: "Your OpenAI key has expired. Add it again in Settings → Models.",
    });
  });

  it("tests and deletes a stored credential, removing its assignments", async () => {
    const session = await guest();
    const store = deps();
    const { summary } = await saveCredential(store, {
      workspaceId: session.workspaceId,
      actorId: session.userId,
      providerId: "openai",
      label: "A",
      values: { apiKey: "key-a" },
    });
    await assignRoleModels(store, session, {
      planner: [],
      worker: [{ credentialId: summary.id, model: "gpt-6.2-astra" }],
      fast: [],
    });
    const failing = deps({
      box: store.box,
      fetchImpl: () => Promise.resolve(new Response("{}", { status: 401 })),
    });
    expect((await testCredential(failing, session, summary.id)).status).toBe("invalid");
    expect((await listCredentials(store, session))[0]?.lastStatus).toBe("invalid");
    expect(await deleteCredential(store, session, summary.id)).toBe(true);
    expect(await deleteCredential(store, session, summary.id)).toBe(false);
    expect(
      await withTenant(app.db, session.userId, (tx) => tx.select().from(modelRoleAssignments)),
    ).toEqual([]);
  });

  it("refuses an assignment to a credential of another workspace", async () => {
    const a = await guest();
    const b = await guest();
    const store = deps();
    const { summary } = await saveCredential(store, {
      workspaceId: a.workspaceId,
      actorId: a.userId,
      providerId: "openai",
      label: "A",
      values: { apiKey: "key-a" },
    });
    await expect(
      assignRoleModels(store, b, {
        planner: [{ credentialId: summary.id, model: "gpt-6.2-astra" }],
        worker: [],
        fast: [],
      }),
    ).rejects.toBeInstanceOf(ModelCredentialError);
  });

  it("checks a custom endpoint before saving and pins it for runs", async () => {
    const session = await guest();
    const endpoint = {
      production: true,
      selfHostedOwner: false,
      resolveDns: (host: string) =>
        Promise.resolve(host === "models.example" ? ["93.184.216.34"] : ["10.0.0.1"]),
    };
    const store = deps({ endpoint });
    const base = { workspaceId: session.workspaceId, actorId: session.userId, label: "Proxy" };
    await expect(
      saveCredential(store, {
        ...base,
        providerId: "custom-openai-compatible",
        values: { baseUrl: "http://169.254.169.254/v1" },
      }),
    ).rejects.toMatchObject({ code: "invalid_field", message: "That address is not allowed." });
    await expect(
      saveCredential(deps(), {
        ...base,
        providerId: "custom-openai-compatible",
        values: { baseUrl: "https://models.example/v1" },
      }),
    ).rejects.toMatchObject({ code: "invalid_field" });
    const { summary } = await saveCredential(store, {
      ...base,
      providerId: "custom-openai-compatible",
      values: { baseUrl: "https://models.example/v1", apiKey: "k" },
    });
    await assignRoleModels(store, session, {
      planner: [],
      worker: [{ credentialId: summary.id, model: "my-future-model-9" }],
      fast: [],
    });
    const byok = opened(await loadRunCredentials(store, session, new Date("2026-11-28T10:00:00Z")));
    expect(byok?.credentials[0]).toMatchObject({
      pinnedAddresses: ["93.184.216.34"],
      loopback: false,
    });
    expect(byok?.roles.worker[0]).toMatchObject({
      model: "my-future-model-9",
      contextWindow: 128_000,
      price: null,
    });
  });

  it("checks a provider endpoint typed into a field, not only custom providers", async () => {
    const session = await guest();
    const calls: string[] = [];
    const store = deps({
      endpoint: {
        production: true,
        selfHostedOwner: false,
        resolveDns: (host: string) =>
          Promise.resolve(host === "acme.openai.azure.com" ? ["20.1.2.3"] : ["10.0.0.5"]),
      },
      fetchImpl: (input) => {
        calls.push(input instanceof Request ? input.url : input.toString());
        return Promise.resolve(new Response(JSON.stringify({ data: [{ id: "gpt-4o" }] })));
      },
    });
    const base = { workspaceId: session.workspaceId, actorId: session.userId, label: "Azure" };
    for (const endpoint of [
      "http://169.254.169.254",
      "http://localhost:5432",
      "https://evil.example",
      "https://internal.openai.azure.com.evil.example",
    ])
      await expect(
        saveCredential(store, {
          ...base,
          providerId: "azure-openai",
          values: { endpoint, deployment: "gpt-4o", apiKey: "k" },
        }),
        endpoint,
      ).rejects.toMatchObject({ code: "invalid_field" });
    await expect(
      saveCredential(store, {
        ...base,
        providerId: "azure-openai",
        values: { endpoint: "https://private.openai.azure.com", deployment: "gpt-4o", apiKey: "k" },
      }),
    ).rejects.toMatchObject({ code: "invalid_field" });
    expect(calls).toEqual([]);
    const { summary } = await saveCredential(store, {
      ...base,
      providerId: "azure-openai",
      values: { endpoint: "https://acme.openai.azure.com", deployment: "gpt-4o", apiKey: "k" },
    });
    expect(calls).toEqual(["https://acme.openai.azure.com/openai/v1/models"]);
    await assignRoleModels(store, session, {
      planner: [],
      worker: [{ credentialId: summary.id, model: "gpt-4o" }],
      fast: [],
    });
    const byok = opened(await loadRunCredentials(store, session, new Date("2026-11-28T10:00:00Z")));
    expect(byok?.credentials[0]?.pinnedAddresses).toEqual(["20.1.2.3"]);
  });

  it("uses the visitor's model for every role when only one role is set", async () => {
    const session = await guest();
    const store = deps();
    const { summary } = await saveCredential(store, {
      workspaceId: session.workspaceId,
      actorId: session.userId,
      providerId: "openai",
      label: "A",
      values: { apiKey: "key-a" },
    });
    await assignRoleModels(store, session, {
      planner: [{ credentialId: summary.id, model: "gpt-6.2-astra" }],
      worker: [],
      fast: [],
    });
    const byok = opened(await loadRunCredentials(store, session, new Date("2026-11-28T10:00:00Z")));
    expect(byok !== null && "roles" in byok ? byok.roles.worker[0]?.model : null).toBe(
      "gpt-6.2-astra",
    );
    expect(byok !== null && "roles" in byok ? byok.roles.fast[0]?.model : null).toBe(
      "gpt-6.2-astra",
    );
  });

  it("writes roles and settings together or not at all", async () => {
    const session = await guest();
    const store = deps();
    const save = (label: string) =>
      saveCredential(store, {
        workspaceId: session.workspaceId,
        actorId: session.userId,
        providerId: "openai",
        label,
        values: { apiKey: `key-${label}` },
      });
    const first = await save("a");
    const second = await save("b");
    const only = (credentialId: string) => ({
      planner: [],
      worker: [{ credentialId, model: "gpt-6.2-astra" }],
      fast: [],
    });
    await saveModelSettings(store, session, { roles: only(first.summary.id), ...SETTINGS });
    await expect(
      saveModelSettings(store, session, {
        roles: only(second.summary.id),
        ...SETTINGS,
        runCapUsd: 50,
        monthCapUsd: 10,
      }),
    ).rejects.toThrow();
    const overview = await modelsOverview(store, session, new Date("2026-11-28T10:00:00Z"));
    expect(overview.roles.worker).toEqual([
      expect.objectContaining({ credentialId: first.summary.id, model: "gpt-6.2-astra" }),
    ]);
    expect(overview.settings).toMatchObject({ runCapUsd: 2, monthCapUsd: 20 });
  });

  it("refuses a viewer's writes before any provider call", async () => {
    const { database, owner: session, member: viewer } = await workspaceWithMember("viewer");
    let calls = 0;
    const store = deps({
      app: database,
      fetchImpl: () => {
        calls += 1;
        return modelsResponse();
      },
    });
    const { summary } = await saveCredential(store, {
      workspaceId: session.workspaceId,
      actorId: session.userId,
      providerId: "openai",
      label: "Owner",
      values: { apiKey: "key-owner" },
    });
    calls = 0;
    const forbidden = { code: "forbidden" };
    await expect(
      saveCredential(store, {
        workspaceId: viewer.workspaceId,
        actorId: viewer.userId,
        providerId: "openai",
        label: "Viewer",
        values: { apiKey: "key-viewer" },
      }),
    ).rejects.toMatchObject(forbidden);
    await expect(
      saveModelSettings(store, viewer, {
        roles: { planner: [], worker: [{ credentialId: summary.id, model: "m" }], fast: [] },
        ...SETTINGS,
      }),
    ).rejects.toMatchObject(forbidden);
    await expect(testCredential(store, viewer, summary.id)).rejects.toMatchObject(forbidden);
    await expect(deleteCredential(store, viewer, summary.id)).rejects.toMatchObject(forbidden);
    expect(calls).toBe(0);
    expect((await listCredentials(store, session)).map((row) => row.id)).toEqual([summary.id]);
    await database.close();
  });

  it("holds the key limit when saves race", async () => {
    const session = await guest();
    const store = deps();
    const save = (index: number) =>
      saveCredential(store, {
        workspaceId: session.workspaceId,
        actorId: session.userId,
        providerId: "openai",
        label: `K${String(index)}`,
        values: { apiKey: `key-${String(index)}` },
      });
    for (let index = 0; index < MAX_CREDENTIALS - 1; index += 1) await save(index);
    const raced = await Promise.allSettled([save(100), save(101), save(102)]);
    expect(raced.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    expect(await listCredentials(store, session)).toHaveLength(MAX_CREDENTIALS);
  });

  it("never opens a saved key no role uses", async () => {
    const session = await guest();
    const store = deps();
    const save = (label: string) =>
      saveCredential(store, {
        workspaceId: session.workspaceId,
        actorId: session.userId,
        providerId: "openai",
        label,
        values: { apiKey: `key-${label}` },
      });
    const used = await save("used");
    const unused = await save("unused");
    await withTenant(app.db, session.userId, (tx) =>
      tx
        .update(modelCredentials)
        .set({ ciphertext: "not-a-sealed-value" })
        .where(eq(modelCredentials.id, unused.summary.id)),
    );
    await assignRoleModels(store, session, {
      planner: [],
      worker: [{ credentialId: used.summary.id, model: "gpt-6.2-astra" }],
      fast: [],
    });
    const byok = opened(await loadRunCredentials(store, session, new Date("2026-11-28T10:00:00Z")));
    expect(byok?.credentials.map((credential) => credential.credentialId)).toEqual([
      used.summary.id,
    ]);
  });

  it("labels a Vertex key by its service account key id, not the JSON's last characters", async () => {
    const session = await guest();
    const store = deps({
      fetchImpl: () => Promise.resolve(new Response("{}", { status: 401 })),
    });
    const account = JSON.stringify({
      type: "service_account",
      private_key_id: "0f3e9a7c5b21d4e8",
      private_key: "placeholder, not a key",
      client_email: "delegate@acme-prod.iam.gserviceaccount.com",
    });
    const base = {
      workspaceId: session.workspaceId,
      actorId: session.userId,
      providerId: "vertex",
      label: "Vertex",
    };
    const json = await saveCredential(store, {
      ...base,
      values: { projectId: "acme-prod", location: "global", serviceAccountJson: account },
    });
    expect(json.summary.keyTail).toBe("d4e8");
    const token = await saveCredential(store, {
      ...base,
      values: { projectId: "acme-prod", location: "global", accessToken: "ya29.token.wxyz" },
    });
    expect(token.summary.keyTail).toBe("wxyz");
  });
});

describe("build sandbox credential", () => {
  const token = key("vcp_", "Q1w2E3r4T5y6U7i8O9p0As");
  const values = { accessToken: ` ${token} `, teamId: "team_abc123", projectId: "prj_def456" };
  const checks: unknown[] = [];
  const sandboxDeps = (status: "valid" | "invalid" = "valid") =>
    deps({
      checkSandbox: (credentials) => {
        checks.push(credentials);
        return Promise.resolve({
          status,
          message: status === "valid" ? "A sandbox started and stopped." : "Vercel refused it.",
          models: [],
          warnings: [],
        });
      },
    });

  it("saves through the same store, checks it with a short sandbox and opens it server-side only", async () => {
    const session = await guest();
    const store = sandboxDeps();
    const { summary, check } = await saveCredential(store, {
      workspaceId: session.workspaceId,
      actorId: session.userId,
      providerId: "vercel-sandbox",
      label: "My Vercel",
      values,
    });
    expect(check.status).toBe("valid");
    expect(checks.at(-1)).toEqual({ token, teamId: "team_abc123", projectId: "prj_def456" });
    expect(summary).toMatchObject({ providerId: "vercel-sandbox", keyTail: token.slice(-4) });
    expect(JSON.stringify(await listCredentials(store, session))).not.toContain(token);
    expect(await loadSandboxCredential(store, session, new Date("2026-11-28T10:00:00Z"))).toEqual({
      credentialId: summary.id,
      token,
      teamId: "team_abc123",
      projectId: "prj_def456",
    });
    const other = await guest();
    expect(await loadSandboxCredential(store, other, new Date("2026-11-28T10:00:00Z"))).toBeNull();
    await testCredential(store, session, summary.id);
    expect(checks).toHaveLength(2);
    expect(await loadRunCredentials(store, session, new Date("2026-11-28T10:00:00Z"))).toBeNull();
  });

  it("never offers a sandbox token to a model role and skips one Vercel refused", async () => {
    const session = await guest();
    const store = sandboxDeps("invalid");
    const { summary } = await saveCredential(store, {
      workspaceId: session.workspaceId,
      actorId: session.userId,
      providerId: "vercel-sandbox",
      label: "Revoked",
      values,
    });
    expect(
      await loadSandboxCredential(store, session, new Date("2026-11-28T10:00:00Z")),
    ).toBeNull();
    await expect(
      assignRoleModels(store, session, {
        planner: [],
        worker: [{ credentialId: summary.id, model: "anything" }],
        fast: [],
      }),
    ).rejects.toBeInstanceOf(ModelCredentialError);
  });

  it("is not loaded once it has expired or when the store cannot open it", async () => {
    const session = await guest();
    const store = sandboxDeps();
    const { summary } = await saveCredential(store, {
      workspaceId: session.workspaceId,
      actorId: session.userId,
      providerId: "vercel-sandbox",
      label: "Expiring",
      values,
    });
    expect(
      await loadSandboxCredential(
        { ...store, box: null },
        session,
        new Date("2026-11-28T10:00:00Z"),
      ),
    ).toBeNull();
    const row = await storedRow(session.userId, summary.id);
    expect(row.expiresAt).not.toBeNull();
    expect(
      await loadSandboxCredential(store, session, new Date("2026-11-28T10:00:00Z")),
    ).not.toBeNull();
    expect(
      await loadSandboxCredential(store, session, new Date("2027-06-01T00:00:00Z")),
    ).toBeNull();
  });
});
