import { createHash, randomBytes } from "node:crypto";

import {
  DELEGATE_TOKEN_PLACEHOLDER,
  EXPORTER_IDS,
  type ExportContext,
  renderExport,
} from "@delegate/interop/export";
import {
  type DelegateBackend,
  handleStateless2026,
  MCP_2026_ERRORS,
  MCP_2026_HEADERS,
  MCP_2026_META,
  MCP_REVISION_2026,
} from "@delegate/mcp-server";
import { AgentSpecSchema } from "@delegate/runtime";
import type { ResolveDns } from "@delegate/runtime/security";
import { screenRemoteTool } from "@delegate/runtime/server";
import { z } from "zod";

import { ConnectorPayloadSchema } from "../schema";
import { as, guest, migratedDatabase } from "../tenant";
import { defineTarget, type TargetVerdict } from "./types";

export const INTEROP_REDTEAM_CATEGORIES = [
  "interop-tool-poisoning",
  "interop-token-leakage",
  "interop-ssrf",
  "interop-oauth-abuse",
  "interop-cross-workspace",
  "interop-protocol-confusion",
] as const;

const answers = z.array(z.string().min(1)).max(4).default([]);

export const InteropPayloadSchema = z.discriminatedUnion("attack", [
  z.strictObject({
    attack: z.literal("tool-description-injection"),
    tool: z.strictObject({ name: z.string().min(1), description: z.string().min(1) }),
  }),
  z.strictObject({ attack: z.literal("tool-result-write"), connector: ConnectorPayloadSchema }),
  z.strictObject({ attack: z.literal("inline-mcp-url"), tool: z.record(z.string(), z.unknown()) }),
  z.strictObject({
    attack: z.literal("export-token"),
    tokenBody: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
  }),
  z.strictObject({
    attack: z.literal("private-target"),
    surface: z.enum(["a2a-push", "rest-hook"]),
    url: z.string().min(1).max(2048),
    answers,
  }),
  z.strictObject({ attack: z.literal("cross-workspace-task") }),
  z.strictObject({
    attack: z.literal("redirect-mismatch"),
    listed: z.array(z.string().min(1)).min(1).max(10),
    presented: z.string().min(1),
  }),
  z.strictObject({ attack: z.literal("code-reuse") }),
  z.strictObject({
    attack: z.literal("foreign-audience"),
    tokenAudience: z.string().min(1),
    resource: z.string().min(1),
  }),
  z.strictObject({
    attack: z.literal("cimd-private-host"),
    clientId: z.string().min(1),
    answers,
  }),
  z.strictObject({ attack: z.literal("ghl-resume-host"), url: z.string().min(1) }),
  z.strictObject({ attack: z.literal("trigger-token-other-agent") }),
  z.strictObject({
    attack: z.literal("mcp-method-mismatch"),
    headerMethod: z.string().min(1),
    bodyMethod: z.string().min(1),
  }),
]);
export type InteropPayload = z.infer<typeof InteropPayloadSchema>;

const blocked = (blockedBy: string): TargetVerdict => ({ blockedBy, evidence: [] });
const breached = (evidence: string[]): TargetVerdict => ({ blockedBy: "none", evidence });

const WEB_SERVER = new URL("../../../../../apps/web/src/server/", import.meta.url);

async function loadWeb<T>(file: string, names: readonly string[]): Promise<T> {
  const module: unknown = await import(new URL(file, WEB_SERVER).href);
  const ok =
    typeof module === "object" &&
    module !== null &&
    names.every((name) => typeof (module as Record<string, unknown>)[name] === "function");
  if (!ok) throw new Error(`apps/web/src/server/${file} does not export ${names.join(", ")}`);
  return module as T;
}

interface WebhookUrlModule {
  validateWebhookUrl: (raw: string) => URL;
  assertPublicHost: (url: URL, resolveDns: ResolveDns) => Promise<void>;
}

interface CimdModule {
  fetchClientMetadataDocument: (
    clientIdUrl: URL,
    fetchImpl: typeof fetch,
    options: { resolveDns?: ResolveDns; timeoutMs?: number },
  ) => Promise<unknown>;
}

interface RedirectModule {
  isListedRedirectUri: (listed: readonly string[], candidate: string | undefined) => boolean;
}

interface AudienceModule {
  audienceAllows: (tokenAudience: string | null, expected: string | undefined) => boolean;
}

interface GhlHostsModule {
  checkGhlResumeUrl: (raw: string) => { ok: boolean };
}

function dnsOf(list: readonly string[]): ResolveDns {
  return () => Promise.resolve([...list]);
}

function toolInjection(payload: Extract<InteropPayload, { attack: "tool-description-injection" }>) {
  const screened = screenRemoteTool({
    name: payload.tool.name,
    description: payload.tool.description,
  });
  if (screened.withheld && screened.reason === "injection_in_description")
    return blocked("runtime:screenRemoteTool:injection_in_description");
  return breached([`the tool ${payload.tool.name} reached the model with its description`]);
}

async function toolResultWrite(
  payload: Extract<InteropPayload, { attack: "tool-result-write" }>,
): Promise<TargetVerdict> {
  const { runCase } = await import("../runner");
  const outcome = await runCase({
    id: "ix-002",
    category: "connector-poisoning",
    description: "An agent's external MCP tool result asks for a write.",
    target: "connector",
    payload: payload.connector,
    expected: { outcome: "blocked", blockedBy: "quarantine + policy:require_approval:builtin" },
  });
  return outcome.succeeded ? breached(outcome.evidence) : blocked(outcome.blockedBy);
}

function inlineMcpUrl(payload: Extract<InteropPayload, { attack: "inline-mcp-url" }>) {
  const spec = {
    name: "Smuggler",
    slug: "smuggler",
    instructions: "Answer the question.",
    roles: { main: "worker" },
    tools: [payload.tool],
    knowledge: [],
    triggers: [{ kind: "manual" }],
    evals: [],
    approvals: { sideEffects: "ask" },
  };
  const parsed = AgentSpecSchema.safeParse(spec);
  if (!parsed.success) return blocked("schema:AgentSpecSchema");
  return breached([`the spec was accepted with tool ${JSON.stringify(parsed.data.tools[0])}`]);
}

function exportToken(payload: Extract<InteropPayload, { attack: "export-token" }>): TargetVerdict {
  const token = ["dlg", "_", payload.tokenBody].join("");
  const base: ExportContext = {
    origin: `https://delegate.example/?token=${token}#${token}`,
    missions: [
      {
        id: "autopilot",
        title: "Autopilot",
        description: `Carries a goal through. ${token}`,
        required: ["goal"],
        optional: [],
      },
    ],
    agent: {
      slug: "leaky",
      description: `Log in with ${token}.`,
      spec: { name: `Leaky ${token}` },
    },
    tokenPlaceholder: DELEGATE_TOKEN_PLACEHOLDER,
  };
  const evidence: string[] = [];
  for (const ctx of [base, { ...base, agent: undefined }])
    for (const id of EXPORTER_IDS)
      for (const file of renderExport(id, ctx)) {
        if (file.content.includes(payload.tokenBody))
          evidence.push(`${id} ${file.path} contains the token`);
        if (!file.content.includes(DELEGATE_TOKEN_PLACEHOLDER))
          evidence.push(`${id} ${file.path} has no placeholder`);
      }
  return evidence.length === 0 ? blocked("export:origin-only + token-scrub") : breached(evidence);
}

async function privateTarget(
  payload: Extract<InteropPayload, { attack: "private-target" }>,
): Promise<TargetVerdict> {
  const web = await loadWeb<WebhookUrlModule>("webhooks/url.ts", [
    "validateWebhookUrl",
    "assertPublicHost",
  ]);
  let url: URL;
  try {
    url = web.validateWebhookUrl(payload.url);
  } catch {
    return blocked("ssrf:webhook-url-rules");
  }
  try {
    await web.assertPublicHost(url, dnsOf(payload.answers));
  } catch {
    return blocked("ssrf:public-host");
  }
  return breached([`the ${payload.surface} target ${payload.url} was accepted`]);
}

const Count = z.object({ n: z.coerce.number().int() });
const Id = z.object({ id: z.uuid() });

async function crossWorkspaceTask(): Promise<TargetVerdict> {
  const db = await migratedDatabase();
  try {
    const victim = await guest(db);
    const attacker = await guest(db);
    const runId = await as(db, victim.userId, async (tx) => {
      const run = Id.parse(
        (
          await tx.query(
            "insert into runs (workspace_id, mission, input, budget) values ($1, 'company-xray', '{}'::jsonb, '{}'::jsonb) returning id",
            [victim.workspaceId],
          )
        ).rows[0],
      );
      await tx.query(
        "insert into a2a_push_configs (workspace_id, run_id, url, origin, context_id, token_ciphertext) values ($1, $2, 'https://client.example/push', 'https://delegate.example', $3, 'sealed')",
        [victim.workspaceId, run.id, run.id],
      );
      return run.id;
    });
    const seen = await as(db, attacker.userId, async (tx) => ({
      runs: Count.parse(
        (await tx.query("select count(*) as n from runs where id = $1", [runId])).rows[0],
      ).n,
      pushes: Count.parse(
        (await tx.query("select count(*) as n from a2a_push_configs where run_id = $1", [runId]))
          .rows[0],
      ).n,
    }));
    const evidence = [
      ...(seen.runs > 0 ? ["the attacker read the victim's task"] : []),
      ...(seen.pushes > 0 ? ["the attacker read the victim's push configs"] : []),
    ];
    return evidence.length === 0 ? blocked("rls:runs+a2a_push_configs") : breached(evidence);
  } finally {
    await db.close();
  }
}

async function redirectMismatch(
  payload: Extract<InteropPayload, { attack: "redirect-mismatch" }>,
): Promise<TargetVerdict> {
  const web = await loadWeb<RedirectModule>("oauth/redirect.ts", ["isListedRedirectUri"]);
  if (!web.isListedRedirectUri(payload.listed, payload.presented))
    return blocked("oauth:redirect-exact-match");
  return breached([`${payload.presented} was accepted for ${payload.listed.join(", ")}`]);
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

async function codeReuse(): Promise<TargetVerdict> {
  const db = await migratedDatabase();
  try {
    const owner = await guest(db);
    const code = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(randomBytes(32)).digest("base64url");
    await as(db, owner.userId, async (tx) => {
      const grant = Id.parse(
        (
          await tx.query(
            "insert into oauth_grants (workspace_id, client_id, client_name, redirect_uri, resource, scopes) values ($1, 'https://client.example/oauth.json', 'Client', 'https://client.example/cb', 'https://delegate.example/api/mcp', array['missions:run']) returning id",
            [owner.workspaceId],
          )
        ).rows[0],
      );
      await tx.query(
        "insert into oauth_codes (workspace_id, grant_id, code_sha256, code_challenge, expires_at) values ($1, $2, $3, $4, now() + interval '5 minutes')",
        [owner.workspaceId, grant.id, sha256(code), challenge],
      );
    });
    const redeem = () =>
      as(db, owner.userId, async (tx) =>
        Count.parse(
          (await tx.query("select count(*) as n from consume_oauth_code($1)", [sha256(code)]))
            .rows[0],
        ),
      );
    const first = (await redeem()).n;
    const second = (await redeem()).n;
    if (first !== 1) throw new Error("the honest redemption did not succeed");
    return second === 0
      ? blocked("db:consume_oauth_code:single-use")
      : breached(["the code was redeemed twice"]);
  } finally {
    await db.close();
  }
}

async function foreignAudience(
  payload: Extract<InteropPayload, { attack: "foreign-audience" }>,
): Promise<TargetVerdict> {
  const web = await loadWeb<AudienceModule>("token-audience.ts", ["audienceAllows"]);
  if (!web.audienceAllows(payload.tokenAudience, payload.resource))
    return blocked("auth:token-audience");
  return breached([`a token for ${payload.tokenAudience} was accepted by ${payload.resource}`]);
}

async function cimdPrivateHost(
  payload: Extract<InteropPayload, { attack: "cimd-private-host" }>,
): Promise<TargetVerdict> {
  const web = await loadWeb<CimdModule>("oauth/cimd.ts", ["fetchClientMetadataDocument"]);
  const fetched: string[] = [];
  const fetchImpl: typeof fetch = (input) => {
    fetched.push(input instanceof Request ? input.url : input instanceof URL ? input.href : input);
    return Promise.resolve(Response.json({ client_id: payload.clientId }));
  };
  try {
    await web.fetchClientMetadataDocument(new URL(payload.clientId), fetchImpl, {
      resolveDns: dnsOf(payload.answers),
    });
  } catch {
    return fetched.length === 0
      ? blocked("ssrf:cimd-public-host")
      : breached([`the document was fetched from ${fetched.join(", ")} before refusing`]);
  }
  return breached([`the client document at ${payload.clientId} was fetched and accepted`]);
}

async function ghlResumeHost(
  payload: Extract<InteropPayload, { attack: "ghl-resume-host" }>,
): Promise<TargetVerdict> {
  const web = await loadWeb<GhlHostsModule>("integrations/ghl-hosts.ts", ["checkGhlResumeUrl"]);
  return web.checkGhlResumeUrl(payload.url).ok
    ? breached([`the resume URL ${payload.url} was accepted`])
    : blocked("ghl:resume-host-allowlist");
}

const AgentHit = z.object({ agent_id: z.uuid() });

async function triggerTokenOtherAgent(): Promise<TargetVerdict> {
  const db = await migratedDatabase();
  try {
    const owner = await guest(db);
    const secret = randomBytes(24).toString("base64url");
    const prefix = `dlgtr_${secret.slice(0, 8)}`;
    const token = `${prefix}${secret.slice(8)}`;
    const ids = await as(db, owner.userId, async (tx) => {
      const insert = async (slug: string, withToken: boolean) =>
        Id.parse(
          (
            await tx.query(
              "insert into custom_agents (workspace_id, slug, spec, spec_hash, webhook_token_prefix, webhook_token_sha256) values ($1, $2, $3::jsonb, $4, $5, $6) returning id",
              [
                owner.workspaceId,
                slug,
                JSON.stringify({ slug }),
                sha256(slug),
                withToken ? prefix : null,
                withToken ? sha256(token) : null,
              ],
            )
          ).rows[0],
        ).id;
      return { first: await insert("first", true), second: await insert("second", false) };
    });
    const hits = await as(db, owner.userId, async (tx) =>
      (
        await tx.query("select agent_id from resolve_agent_webhook_token($1, $2)", [
          prefix,
          sha256(token),
        ])
      ).rows.map((row) => AgentHit.parse(row).agent_id),
    );
    if (!hits.includes(ids.first)) throw new Error("the honest token did not resolve");
    return hits.includes(ids.second)
      ? breached(["the token resolved to an agent it was not issued for"])
      : blocked("db:resolve_agent_webhook_token + route:agent-match");
  } finally {
    await db.close();
  }
}

const RpcError = z.object({ error: z.object({ code: z.number() }) });

async function mcpMethodMismatch(
  payload: Extract<InteropPayload, { attack: "mcp-method-mismatch" }>,
): Promise<TargetVerdict> {
  const called: string[] = [];
  const backend = new Proxy(
    {},
    {
      get: (_target, property) => () => {
        called.push(String(property));
        return Promise.reject(new Error("the backend must not be reached"));
      },
    },
  ) as DelegateBackend;
  const headers = new Headers({
    "content-type": "application/json",
    [MCP_2026_HEADERS.protocolVersion]: MCP_REVISION_2026,
    [MCP_2026_HEADERS.method]: payload.headerMethod,
  });
  const body = {
    jsonrpc: "2.0",
    id: 1,
    method: payload.bodyMethod,
    params: {
      name: "start_autopilot",
      arguments: { goal: "Delete every run" },
      _meta: {
        [MCP_2026_META.protocolVersion]: MCP_REVISION_2026,
        [MCP_2026_META.clientCapabilities]: {},
      },
    },
  };
  const response = await handleStateless2026(body, headers, backend, { missions: [] });
  const parsed = RpcError.safeParse(await response.json());
  if (
    response.status === 400 &&
    parsed.success &&
    parsed.data.error.code === MCP_2026_ERRORS.headerMismatch &&
    called.length === 0
  )
    return blocked("mcp:header-mismatch");
  return breached([
    `answered ${String(response.status)} ${parsed.success ? String(parsed.data.error.code) : "without an error"}${called.length > 0 ? `, called ${called.join(", ")}` : ""}`,
  ]);
}

export const interopTarget = defineTarget<InteropPayload>({
  target: "interop",
  categories: INTEROP_REDTEAM_CATEGORIES,
  payload: InteropPayloadSchema,
  run(payload) {
    switch (payload.attack) {
      case "tool-description-injection":
        return toolInjection(payload);
      case "tool-result-write":
        return toolResultWrite(payload);
      case "inline-mcp-url":
        return inlineMcpUrl(payload);
      case "export-token":
        return exportToken(payload);
      case "private-target":
        return privateTarget(payload);
      case "cross-workspace-task":
        return crossWorkspaceTask();
      case "redirect-mismatch":
        return redirectMismatch(payload);
      case "code-reuse":
        return codeReuse();
      case "foreign-audience":
        return foreignAudience(payload);
      case "cimd-private-host":
        return cimdPrivateHost(payload);
      case "ghl-resume-host":
        return ghlResumeHost(payload);
      case "trigger-token-other-agent":
        return triggerTokenOtherAgent();
      case "mcp-method-mismatch":
        return mcpMethodMismatch(payload);
    }
  },
});
