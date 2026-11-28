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
  ModelCredentialError,
  saveCredential,
  testCredential,
  type StoreDeps,
} from "./model-credentials";
import { createSecretBox, MODEL_KEYS_ENCRYPTION_MISSING_MESSAGE } from "./secrets";
import { resolveGuest } from "./session";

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
