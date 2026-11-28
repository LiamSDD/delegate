import { createHash, randomBytes } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import nextConfig, { WELL_KNOWN_REWRITES } from "../../../next.config";

import { INTEROP } from "@/flags";

import { handleA2aRequest } from "../a2a/backend";
import type { InteropSwitch } from "../agents/api";
import { type ApiDeps, startRunForSession } from "../api";
import { createApiToken, listApiTokens, MAX_ACTIVE_TOKENS } from "../api-tokens";
import { type AppDatabase, createPgliteAppDatabase } from "../db";
import { createFakeRunner } from "../fake-runner";
import { handleMcp } from "../mcp-endpoint";
import { createRunRegistry } from "../run-registry";
import { getRunRecord } from "../runs";
import {
  createRateLimiter,
  type GuestSession,
  resolveGuest,
  SESSION_COOKIE,
  signSession,
} from "../session";
import { createBackground, dispatchV1, testV1Deps, v1Request } from "../v1/testing";
import { handleAuthorizeDecision } from "./authorize";
import { CIMD_MAX_BYTES, ClientMetadataError, fetchClientMetadataDocument } from "./cimd";
import type { OAuthDeps } from "./deps";
import {
  handleAuthorizationServerMetadata,
  handleProtectedResourceMetadata,
  OAUTH_SCOPES,
} from "./metadata";
import { handleRegister } from "./register";
import { handleToken } from "./token";

const ORIGIN = "https://delegate.example";
const SECRET = "s".repeat(32);
const CLIENT_ID = "https://client.example/oauth/metadata.json";
const REDIRECT = "https://client.example/callback";
const LOOPBACK = "http://127.0.0.1:33418/callback";
const PUBLIC_ADDRESS = "93.184.216.34";

const ON: InteropSwitch = { env: {}, flags: { ...INTEROP, mcpOAuth: true } };
const OFF: InteropSwitch = { env: {}, flags: { ...INTEROP, mcpOAuth: false } };

let app: AppDatabase;
const background: Promise<void>[] = [];
const v1Background = createBackground();

beforeAll(async () => {
  app = await createPgliteAppDatabase();
});

afterAll(async () => {
  await Promise.allSettled(background);
  await v1Background.stop();
  await app.close();
});

function apiDeps(): ApiDeps {
  return {
    app: () => Promise.resolve(app),
    secret: () => SECRET,
    guestLimiter: createRateLimiter({ limit: 50, windowMs: 3_600_000 }),
    ipLimiter: createRateLimiter({ limit: 50, windowMs: 3_600_000 }),
    registry: createRunRegistry(),
    runner: () => ({ execution: "simulated", run: createFakeRunner({ delayMs: 0 }) }),
    schedule: (task) => {
      background.push(task());
    },
    production: false,
  };
}

const CLIENT_DOCUMENT = {
  client_id: CLIENT_ID,
  client_name: "Example MCP client",
  redirect_uris: [REDIRECT, LOOPBACK],
  grant_types: ["authorization_code"],
  response_types: ["code"],
  token_endpoint_auth_method: "none",
};

interface FakeWeb {
  documents: Map<string, () => Response>;
  dns: Map<string, string[]>;
  fetched: string[];
}

function fakeWeb(): FakeWeb {
  return {
    documents: new Map([[CLIENT_ID, () => Response.json(CLIENT_DOCUMENT)]]),
    dns: new Map(),
    fetched: [],
  };
}

function oauthDeps(web: FakeWeb = fakeWeb(), interop: InteropSwitch = ON): OAuthDeps {
  return {
    api: apiDeps(),
    interop,
    resolveDns: (host) => Promise.resolve(web.dns.get(host) ?? [PUBLIC_ADDRESS]),
    fetchImpl: (input) => {
      const url = input instanceof Request ? input.url : String(input);
      web.fetched.push(url);
      const respond = web.documents.get(url);
      return Promise.resolve(
        respond === undefined ? new Response("missing", { status: 404 }) : respond(),
      );
    },
    limiter: createRateLimiter({ limit: 1_000, windowMs: 60_000 }),
  };
}

function pkce() {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

async function visitor(): Promise<GuestSession> {
  const { session } = await resolveGuest(app, undefined, SECRET);
  return session;
}

function decision(
  session: GuestSession,
  params: Record<string, string>,
  choice: "approve" | "deny" = "approve",
) {
  return new Request(`${ORIGIN}/api/oauth/authorize`, {
    method: "POST",
    headers: {
      host: "delegate.example",
      origin: ORIGIN,
      "content-type": "application/json",
      cookie: `${SESSION_COOKIE}=${signSession(session, SECRET)}`,
    },
    body: JSON.stringify({ ...params, decision: choice }),
  });
}

function authorizeParams(overrides: Record<string, string | undefined> = {}) {
  const { challenge } = pkce();
  const base: Record<string, string | undefined> = {
    response_type: "code",
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT,
    code_challenge: challenge,
    code_challenge_method: "S256",
    scope: "missions:run agents:run",
    state: "state-123",
    resource: `${ORIGIN}/api/mcp`,
    ...overrides,
  };
  return Object.fromEntries(
    Object.entries(base).flatMap(([key, value]) => (value === undefined ? [] : [[key, value]])),
  );
}

const RedirectSchema = z.object({ redirectTo: z.string() });
const RefusalSchema = z.strictObject({ error: z.string(), message: z.string() });

async function authorize(
  session: GuestSession,
  params: Record<string, string>,
  deps: OAuthDeps = oauthDeps(),
): Promise<URL> {
  const response = await handleAuthorizeDecision(decision(session, params), deps);
  expect(response.status).toBe(200);
  return new URL(RedirectSchema.parse(await response.json()).redirectTo);
}

function tokenRequest(fields: Record<string, string>) {
  return new Request(`${ORIGIN}/api/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields).toString(),
  });
}

const TokenSchema = z.object({
  access_token: z.string(),
  token_type: z.literal("Bearer"),
  expires_in: z.literal(3600),
  scope: z.string(),
});
const TokenErrorSchema = z.object({ error: z.string(), error_description: z.string() });

async function codeFor(
  session: GuestSession,
  overrides: Record<string, string | undefined> = {},
  deps: OAuthDeps = oauthDeps(),
) {
  const { verifier, challenge } = pkce();
  const redirect = await authorize(
    session,
    authorizeParams({ code_challenge: challenge, ...overrides }),
    deps,
  );
  const code = redirect.searchParams.get("code");
  if (code === null) throw new Error(`no code in ${redirect.href}`);
  return { code, verifier, redirect };
}

async function exchange(fields: Record<string, string>, deps: OAuthDeps = oauthDeps()) {
  return handleToken(tokenRequest(fields), deps);
}

function mcpList(token: string | null, interop: InteropSwitch = ON) {
  return handleMcp(
    new Request(`${ORIGIN}/api/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-06-18",
        ...(token === null ? {} : { authorization: `Bearer ${token}` }),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    }),
    apiDeps(),
    createRateLimiter({ limit: 100, windowMs: 60_000 }),
    interop,
  );
}

const ToolListSchema = z.object({
  result: z.object({ tools: z.array(z.object({ name: z.string() })) }),
});

const ToolCallSchema = z.object({
  result: z.object({
    content: z.array(z.object({ type: z.literal("text"), text: z.string() })),
    isError: z.boolean().optional(),
  }),
});

async function mcpTool(token: string, name: string, args: Record<string, unknown>) {
  const response = await handleMcp(
    new Request(`${ORIGIN}/api/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-06-18",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    }),
    apiDeps(),
    createRateLimiter({ limit: 100, windowMs: 60_000 }),
    ON,
  );
  expect(response.status).toBe(200);
  const body = ToolCallSchema.parse(await response.json());
  return { isError: body.result.isError === true, text: body.result.content[0]?.text ?? "" };
}

async function grantedToken(session: GuestSession, overrides: Record<string, string>) {
  const { code, verifier } = await codeFor(session, overrides);
  const response = await exchange({
    grant_type: "authorization_code",
    code,
    redirect_uri: REDIRECT,
    client_id: CLIENT_ID,
    code_verifier: verifier,
    ...(overrides.resource === undefined ? {} : { resource: overrides.resource }),
  });
  expect(response.status).toBe(200);
  return TokenSchema.parse(await response.json()).access_token;
}

async function waitingXray(session: GuestSession): Promise<string> {
  const started = await startRunForSession(
    app,
    session,
    { missionId: "company-xray", input: { url: "https://acme.example" } },
    apiDeps(),
    { autoApprovePlan: false },
  );
  if (!started.ok) throw new Error(`the run did not start (${String(started.response.status)})`);
  return started.runId;
}

describe("OAuth metadata", () => {
  it("PRM lists the MCP resource and this origin as the authorization server", async () => {
    const response = handleProtectedResourceMetadata(
      new Request(`${ORIGIN}/.well-known/oauth-protected-resource`),
      ON,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      resource: `${ORIGIN}/api/mcp`,
      authorization_servers: [ORIGIN],
      scopes_supported: ["missions:run", "agents:run"],
      bearer_methods_supported: ["header"],
      resource_name: "Delegate",
    });
    const server = handleAuthorizationServerMetadata(
      new Request(`${ORIGIN}/.well-known/oauth-authorization-server`),
      ON,
    );
    expect(await server.json()).toMatchObject({
      issuer: ORIGIN,
      authorization_endpoint: `${ORIGIN}/oauth/authorize`,
      token_endpoint: `${ORIGIN}/api/oauth/token`,
      registration_endpoint: `${ORIGIN}/api/oauth/register`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
      scopes_supported: [...OAUTH_SCOPES],
    });
  });

  it("serves both documents under /.well-known through rewrites", async () => {
    const rewrites = await nextConfig.rewrites?.();
    expect(rewrites).toEqual(WELL_KNOWN_REWRITES);
    expect(WELL_KNOWN_REWRITES).toEqual(
      expect.arrayContaining([
        {
          source: "/.well-known/oauth-protected-resource",
          destination: "/api/oauth/protected-resource",
        },
        {
          source: "/.well-known/oauth-protected-resource/api/mcp",
          destination: "/api/oauth/protected-resource",
        },
        {
          source: "/.well-known/oauth-authorization-server",
          destination: "/api/oauth/authorization-server",
        },
      ]),
    );
  });

  it("serves neither document while mcpOAuth is off", () => {
    expect(
      handleProtectedResourceMetadata(new Request(`${ORIGIN}/.well-known/x`), OFF).status,
    ).toBe(404);
    expect(
      handleAuthorizationServerMetadata(new Request(`${ORIGIN}/.well-known/x`), OFF).status,
    ).toBe(404);
  });
});

describe("authorization", () => {
  it("authorize refuses a redirect_uri not exactly listed by the client document", async () => {
    const session = await visitor();
    for (const redirect_uri of [
      `${REDIRECT}/`,
      `${REDIRECT}?next=1`,
      "http://127.0.0.1:33419/callback",
      "https://attacker.example/callback",
    ]) {
      const response = await handleAuthorizeDecision(
        decision(session, authorizeParams({ redirect_uri })),
        oauthDeps(),
      );
      expect(response.status, redirect_uri).toBe(400);
      expect(response.headers.get("location")).toBeNull();
      expect(RefusalSchema.parse(await response.json()).error).toBe("invalid_request");
    }
    const loopback = await authorize(session, authorizeParams({ redirect_uri: LOOPBACK }));
    expect(loopback.origin).toBe("http://127.0.0.1:33418");
  });

  it("refuses an unknown client and a document that does not name itself, without redirecting", async () => {
    const session = await visitor();
    const web = fakeWeb();
    web.documents.set("https://liar.example/client.json", () =>
      Response.json({ ...CLIENT_DOCUMENT, client_id: CLIENT_ID }),
    );
    for (const client_id of [
      "https://liar.example/client.json",
      "https://missing.example/client.json",
      "dlgoc_abcdefghijklmnopqrstuv",
      "not a client",
    ]) {
      const response = await handleAuthorizeDecision(
        decision(session, authorizeParams({ client_id })),
        oauthDeps(web),
      );
      expect(response.status, client_id).toBe(400);
      expect(RefusalSchema.parse(await response.json()).error).toBe("invalid_client");
    }
  });

  it("redirects with iss and state, and access_denied when the visitor says no", async () => {
    const session = await visitor();
    const { redirect } = await codeFor(session);
    expect(redirect.origin + redirect.pathname).toBe(REDIRECT);
    expect(redirect.searchParams.get("iss")).toBe(ORIGIN);
    expect(redirect.searchParams.get("state")).toBe("state-123");
    const denied = await handleAuthorizeDecision(
      decision(session, authorizeParams(), "deny"),
      oauthDeps(),
    );
    const url = new URL(RedirectSchema.parse(await denied.json()).redirectTo);
    expect(url.searchParams.get("error")).toBe("access_denied");
    expect(url.searchParams.get("iss")).toBe(ORIGIN);
    expect(url.searchParams.get("code")).toBeNull();
  });

  it("refuses a cross-site decision", async () => {
    const session = await visitor();
    const request = decision(session, authorizeParams());
    const forged = new Request(request, {
      headers: { ...Object.fromEntries(request.headers), origin: "https://attacker.example" },
    });
    expect((await handleAuthorizeDecision(forged, oauthDeps())).status).toBe(403);
  });

  it("refuses an unknown resource and unknown scopes by redirecting with the error", async () => {
    const session = await visitor();
    const target = await authorize(
      session,
      authorizeParams({ resource: "https://attacker.example/mcp" }),
    );
    expect(target.searchParams.get("error")).toBe("invalid_target");
    const scope = await authorize(session, authorizeParams({ scope: "missions:run admin" }));
    expect(scope.searchParams.get("error")).toBe("invalid_scope");
  });
});

describe("token endpoint", () => {
  it("token requires PKCE S256 and refuses plain", async () => {
    const session = await visitor();
    for (const overrides of [
      { code_challenge_method: "plain" },
      { code_challenge_method: undefined },
      { code_challenge: undefined },
    ]) {
      const refused = await authorize(session, authorizeParams(overrides));
      expect(refused.searchParams.get("error"), JSON.stringify(overrides)).toBe("invalid_request");
      expect(refused.searchParams.get("code")).toBeNull();
    }
    const plain = randomBytes(32).toString("base64url");
    const asPlain = await codeFor(session, { code_challenge: plain });
    const wrong = await exchange({
      grant_type: "authorization_code",
      code: asPlain.code,
      redirect_uri: REDIRECT,
      client_id: CLIENT_ID,
      code_verifier: plain,
    });
    expect(wrong.status).toBe(400);
    expect(TokenErrorSchema.parse(await wrong.json()).error).toBe("invalid_grant");
    const missing = await codeFor(session);
    const noVerifier = await exchange({
      grant_type: "authorization_code",
      code: missing.code,
      redirect_uri: REDIRECT,
      client_id: CLIENT_ID,
    });
    expect(TokenErrorSchema.parse(await noVerifier.json()).error).toBe("invalid_request");
  });

  it("token refuses a code used twice", async () => {
    const session = await visitor();
    const { code, verifier } = await codeFor(session);
    const fields = {
      grant_type: "authorization_code",
      code,
      redirect_uri: REDIRECT,
      client_id: CLIENT_ID,
      code_verifier: verifier,
      resource: `${ORIGIN}/api/mcp`,
    };
    const first = await exchange(fields);
    expect(first.status).toBe(200);
    expect(first.headers.get("cache-control")).toBe("no-store");
    const token = TokenSchema.parse(await first.json());
    expect(token.scope).toBe("missions:run agents:run");
    expect((await mcpList(token.access_token)).status).toBe(200);
    const second = await exchange(fields);
    expect(second.status).toBe(400);
    expect(TokenErrorSchema.parse(await second.json()).error).toBe("invalid_grant");
    expect((await mcpList(token.access_token)).status).toBe(401);
  });

  it("refuses another client, another redirect and an unsupported grant", async () => {
    const session = await visitor();
    for (const change of [
      { client_id: "https://other.example/client.json" },
      { redirect_uri: LOOPBACK },
      { resource: `${ORIGIN}/a2a` },
    ]) {
      const { code, verifier } = await codeFor(session);
      const response = await exchange({
        grant_type: "authorization_code",
        code,
        redirect_uri: REDIRECT,
        client_id: CLIENT_ID,
        code_verifier: verifier,
        ...change,
      });
      expect(response.status, JSON.stringify(change)).toBe(400);
      expect(TokenErrorSchema.parse(await response.json()).error).toMatch(
        /invalid_grant|invalid_target/,
      );
    }
    const unsupported = await exchange({ grant_type: "client_credentials" });
    expect(TokenErrorSchema.parse(await unsupported.json()).error).toBe("unsupported_grant_type");
  });

  it("token binds audience to the resource parameter; a token for another resource is refused by /api/mcp", async () => {
    const session = await visitor();
    const { code, verifier } = await codeFor(session, { resource: `${ORIGIN}/a2a` });
    const response = await exchange({
      grant_type: "authorization_code",
      code,
      redirect_uri: REDIRECT,
      client_id: CLIENT_ID,
      code_verifier: verifier,
      resource: `${ORIGIN}/a2a`,
    });
    expect(response.status).toBe(200);
    const token = TokenSchema.parse(await response.json());
    const refused = await mcpList(token.access_token);
    expect(refused.status).toBe(401);
    expect(refused.headers.get("www-authenticate")).toContain('error="invalid_token"');
    const v1 = await dispatchV1(
      v1Request("GET", "/runs", { token: token.access_token }),
      testV1Deps(app, v1Background),
    );
    expect(v1.status).toBe(401);
  });

  it("limits a token to its scopes on /api/mcp", async () => {
    const session = await visitor();
    const { code, verifier } = await codeFor(session, { scope: "agents:run" });
    const token = TokenSchema.parse(
      await (
        await exchange({
          grant_type: "authorization_code",
          code,
          redirect_uri: REDIRECT,
          client_id: CLIENT_ID,
          code_verifier: verifier,
        })
      ).json(),
    );
    const listed = ToolListSchema.parse(await (await mcpList(token.access_token)).json());
    const names = listed.result.tools.map((tool) => tool.name);
    expect(names).toContain("get_run");
    for (const missionTool of ["start_mission", "start_autopilot", "approve_plan", "reject_plan"])
      expect(names).not.toContain(missionTool);
  });
});

describe("agents:run tokens and mission runs", () => {
  it("an agents:run token cannot read, list or cancel a mission run over MCP", async () => {
    const session = await visitor();
    const runId = await waitingXray(session);
    const token = await grantedToken(session, { scope: "agents:run" });
    const read = await mcpTool(token, "get_run", { runId });
    expect(read).toEqual({ isError: true, text: "No run with that id is visible to this token." });
    expect((await mcpTool(token, "list_runs", {})).text).not.toContain(runId);
    expect((await mcpTool(token, "get_artifact", { runId, artifactId: "brief" })).isError).toBe(
      true,
    );
    const cancelled = await mcpTool(token, "cancel_run", { runId });
    expect(cancelled).toEqual({
      isError: true,
      text: "No run with that id is visible to this token.",
    });
    const record = await getRunRecord(app, session.userId, runId);
    expect(record?.lastEventType).not.toBe("run.cancelled");
    const both = await grantedToken(session, { scope: "missions:run agents:run" });
    expect((await mcpTool(both, "get_run", { runId })).isError).toBe(false);
    expect((await mcpTool(both, "list_runs", {})).text).toContain(runId);
  });

  it("an agents:run token cannot read or cancel a mission task over A2A", async () => {
    const session = await visitor();
    const runId = await waitingXray(session);
    const token = await grantedToken(session, { scope: "agents:run", resource: `${ORIGIN}/a2a` });
    const a2aDeps = {
      api: apiDeps(),
      interop: { env: {}, flags: { ...INTEROP, a2a: true, agentBuilder: true } },
      limiter: createRateLimiter({ limit: 100, windowMs: 60_000 }),
    };
    for (const method of ["GetTask", "CancelTask", "ListTasks"]) {
      const response = await handleA2aRequest(
        new Request(`${ORIGIN}/a2a/missions/company-xray`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${token}`,
            "a2a-version": "1.0",
          },
          body: JSON.stringify({ jsonrpc: "2.0", id: 7, method, params: { id: runId } }),
        }),
        { kind: "mission", missionId: "company-xray" },
        a2aDeps,
      );
      expect(JSON.stringify(await response.json()), method).not.toContain(runId);
    }
    const record = await getRunRecord(app, session.userId, runId);
    expect(record?.lastEventType).not.toBe("run.cancelled");
  });
});

describe("OAuth tokens in Settings → Connections", () => {
  it("lists live OAuth access, hides expired access and never counts it against the token limit", async () => {
    const session = await visitor();
    const issue = async (deps: OAuthDeps) => {
      const { code, verifier } = await codeFor(session);
      const response = await exchange(
        {
          grant_type: "authorization_code",
          code,
          redirect_uri: REDIRECT,
          client_id: CLIENT_ID,
          code_verifier: verifier,
        },
        deps,
      );
      expect(response.status).toBe(200);
      return TokenSchema.parse(await response.json()).access_token;
    };
    for (let index = 0; index < MAX_ACTIVE_TOKENS; index += 1) await issue(oauthDeps());
    const expired = await issue({
      ...oauthDeps(),
      now: () => new Date(Date.now() - 2 * 3_600_000),
    });
    expect((await mcpList(expired)).status).toBe(401);
    const created = await createApiToken(app, session, "n8n");
    expect(created.token).toMatch(/^dlg_/);
    const listed = await listApiTokens(app, session);
    expect(listed).toHaveLength(MAX_ACTIVE_TOKENS + 1);
    expect(listed.filter((token) => token.name === "OAuth: Example MCP client")).toHaveLength(
      MAX_ACTIVE_TOKENS,
    );
    expect(listed.some((token) => expired.startsWith(token.prefix))).toBe(false);
  });
});

describe("client ID metadata documents", () => {
  it("CIMD fetch refuses a private address", async () => {
    const web = fakeWeb();
    web.dns.set("internal.example", ["10.0.0.5"]);
    web.documents.set("https://internal.example/client.json", () =>
      Response.json({ ...CLIENT_DOCUMENT, client_id: "https://internal.example/client.json" }),
    );
    const deps = oauthDeps(web);
    await expect(
      fetchClientMetadataDocument(new URL("https://internal.example/client.json"), deps.fetchImpl, {
        resolveDns: deps.resolveDns,
      }),
    ).rejects.toBeInstanceOf(ClientMetadataError);
    expect(web.fetched).toEqual([]);
  });

  it("refuses http, a bare origin, a redirect, an oversized and a mismatched document", async () => {
    const web = fakeWeb();
    web.documents.set(
      "https://client.example/moved.json",
      () => new Response(null, { status: 302, headers: { location: CLIENT_ID } }),
    );
    web.documents.set("https://client.example/huge.json", () =>
      Response.json({
        ...CLIENT_DOCUMENT,
        client_id: "https://client.example/huge.json",
        padding: "x".repeat(CIMD_MAX_BYTES),
      }),
    );
    web.documents.set("https://client.example/other.json", () => Response.json(CLIENT_DOCUMENT));
    const deps = oauthDeps(web);
    for (const url of [
      "http://client.example/oauth/metadata.json",
      "https://client.example/",
      "https://client.example/moved.json",
      "https://client.example/huge.json",
      "https://client.example/other.json",
    ])
      await expect(
        fetchClientMetadataDocument(new URL(url), deps.fetchImpl, { resolveDns: deps.resolveDns }),
        url,
      ).rejects.toBeInstanceOf(ClientMetadataError);
    await expect(
      fetchClientMetadataDocument(new URL(CLIENT_ID), deps.fetchImpl, {
        resolveDns: deps.resolveDns,
      }),
    ).resolves.toMatchObject({ client_name: "Example MCP client" });
  });
});

describe("dynamic client registration", () => {
  it("DCR registers a client and returns client_id", async () => {
    const response = await handleRegister(
      new Request(`${ORIGIN}/api/oauth/register`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          client_name: "Legacy MCP client",
          redirect_uris: [LOOPBACK],
          grant_types: ["authorization_code"],
          response_types: ["code"],
          token_endpoint_auth_method: "none",
          application_type: "native",
        }),
      }),
      oauthDeps(),
    );
    expect(response.status).toBe(201);
    const registered = z
      .object({
        client_id: z.string().regex(/^dlgoc_/),
        client_name: z.literal("Legacy MCP client"),
        redirect_uris: z.array(z.string()),
        token_endpoint_auth_method: z.literal("none"),
        client_id_issued_at: z.number(),
      })
      .parse(await response.json());
    const session = await visitor();
    const { code, verifier } = await codeFor(session, {
      client_id: registered.client_id,
      redirect_uri: LOOPBACK,
    });
    const token = await exchange({
      grant_type: "authorization_code",
      code,
      redirect_uri: LOOPBACK,
      client_id: registered.client_id,
      code_verifier: verifier,
    });
    expect(token.status).toBe(200);
  });

  it("refuses confidential clients and unsafe redirect URIs", async () => {
    for (const body of [
      { redirect_uris: ["javascript:alert(1)"] },
      { redirect_uris: ["http://client.example/callback"] },
      { redirect_uris: [REDIRECT], token_endpoint_auth_method: "client_secret_basic" },
      { redirect_uris: [] },
    ]) {
      const response = await handleRegister(
        new Request(`${ORIGIN}/api/oauth/register`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ client_name: "Bad", ...body }),
        }),
        oauthDeps(),
      );
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(z.object({ error: z.string() }).parse(await response.json()).error).toMatch(
        /invalid_redirect_uri|invalid_client_metadata/,
      );
    }
  });

  it("is not served while mcpOAuth is off", async () => {
    const response = await handleRegister(
      new Request(`${ORIGIN}/api/oauth/register`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ client_name: "Off", redirect_uris: [REDIRECT] }),
      }),
      oauthDeps(fakeWeb(), OFF),
    );
    expect(response.status).toBe(404);
  });
});

describe("/api/mcp", () => {
  it("the 401 from /api/mcp carries resource_metadata", async () => {
    const on = await mcpList(null, ON);
    expect(on.status).toBe(401);
    expect(on.headers.get("www-authenticate")).toBe(
      `Bearer realm="delegate", resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource", scope="missions:run agents:run"`,
    );
    const off = await mcpList(null, OFF);
    expect(off.headers.get("www-authenticate")).toBe('Bearer realm="delegate"');
  });

  it("keeps accepting static dlg_ tokens with every tool", async () => {
    const session = await visitor();
    const { token } = await createApiToken(app, session, "n8n");
    const listed = ToolListSchema.parse(await (await mcpList(token)).json());
    expect(listed.result.tools.map((tool) => tool.name)).toContain("start_mission");
  });
});
