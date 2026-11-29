import { randomBytes } from "node:crypto";

import {
  createDbHostedAppStore,
  hostedClaimSecret,
  HostedStoreError,
  markHostedAppClaimed,
  reportHostedApp,
  resolveHostedApp,
  type DbHostedAppStore,
  type HostedAppRecord,
} from "@delegate/db/hosted-apps";
import { isDbCodeStoreReady } from "@delegate/db/studio-code";
import { createDbProjectDataStore } from "@delegate/db/studio-data";
import { createDbDeployStore } from "@delegate/db/studio-deploys";
import { collectStaticBuild } from "@delegate/runtime";
import {
  DEPLOY_KIND_BY_TEMPLATE,
  DeployBundleError,
  DeployError,
  VERCEL_API_HOSTS,
  VercelApiError,
  buildLogLines,
  createPinnedFetch,
  createVercelClient,
  deployHostedApp,
  describeDomain,
  hostAllowlistFetch,
  hostedBundle,
  provisionHostedProject,
  refreshHostedDeploy,
  scanHostedFiles,
  suspendHostedProject,
  systemResolveDns,
  verifyTransferSignature,
  type HostedWaits,
  type VercelClient,
} from "@delegate/runtime/server";
import {
  DomainNameSchema,
  HOSTED_APP_COPY,
  HOSTED_APP_LIMITS,
  ReportRequestSchema,
  hostedAppName,
  hostedAppUrl,
  hostedLimitMessage,
  isApprovedVersion,
  vercelClaimUrl,
  type BuildFile,
  type HostedAppState,
  type HostedDeploy,
  type HostedDeployTrigger,
  type HostingTier,
  type LogLine,
} from "@delegate/studio";
import { createKitCompiler } from "@delegate/studio-kit";
import { z } from "zod";

import { isStudioEnabled } from "@/flags";
import { deploymentOrigin } from "@/lib/public-host";

import { isSameOrigin, type ApiDeps } from "../api";
import type { AppDatabase } from "../db";
import { secretBoxFromEnv } from "../secrets";
import type { GuestSession } from "../session";
import { beaconUrl } from "./analytics";
import { codeProjectStore } from "./code-store";
import {
  guardStudio,
  studioClientAddress,
  studioError,
  studioSession,
  type StudioSession,
} from "./http";
import { studioStore } from "./store";

type Env = Record<string, string | undefined>;

export interface HostedAppDeps {
  api: Pick<ApiDeps, "app" | "secret" | "production" | "schedule">;
  env: Env;
  fetchImpl?: typeof fetch;
  hostedWaits?: HostedWaits;
  nameSuffix?: () => string;
}

export type HostedRuntime = Pick<HostedAppDeps, "env" | "fetchImpl" | "hostedWaits" | "nameSuffix">;

const PRIVATE = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };
const CLAIM_CONTEXT = "hosted-claim:";
const TRANSFER_HOOK_PATH = "/api/hooks/hosting/transfer";
const MAX_HOOK_BYTES = 64 * 1024;
const DEFAULT_WAITS: HostedWaits = {
  sleep: (ms) =>
    new Promise((resolve) => {
      setTimeout(resolve, ms);
    }),
  now: () => Date.now(),
  pollMs: 2_000,
  timeoutMs: 45_000,
};

let kitCompiler: ReturnType<typeof createKitCompiler> | undefined;

function json(headers: Record<string, string>, body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { ...PRIVATE, ...headers } });
}

async function readBody(request: Request): Promise<unknown> {
  const text = await request.text().catch(() => "");
  if (text.trim() === "") return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

export function isHostingConfigured(env: Env): boolean {
  return (env.DELEGATE_HOSTING_TOKEN?.trim() ?? "") !== "";
}

function hostingFetch(deps: Pick<HostedRuntime, "fetchImpl">): typeof fetch {
  return hostAllowlistFetch(
    VERCEL_API_HOSTS,
    deps.fetchImpl ?? createPinnedFetch(systemResolveDns),
  );
}

export function hostingClient(deps: Pick<HostedRuntime, "env" | "fetchImpl">): VercelClient | null {
  const token = deps.env.DELEGATE_HOSTING_TOKEN?.trim() ?? "";
  if (token === "") return null;
  const team = deps.env.DELEGATE_HOSTING_TEAM_ID?.trim() ?? "";
  return createVercelClient({
    token,
    teamId: team === "" ? null : team,
    fetchImpl: hostingFetch(deps),
  });
}

function hostedStore(app: AppDatabase, session: GuestSession): DbHostedAppStore {
  return createDbHostedAppStore(app.db, session);
}

function suffix(): string {
  return randomBytes(3).toString("hex").slice(0, 4);
}

function origin(env: Env): string {
  return deploymentOrigin(env);
}

function reportUrl(env: Env, appId: string): string {
  return `${origin(env)}/hosted/${appId}/report`;
}

interface HostedSource {
  tier: HostingTier;
  projectId: string;
  name: string;
  headVersionId: string | null;
  eligible: boolean;
}

interface HostedVersion {
  id: string;
  number: number;
  approved: boolean;
}

async function loadSource(
  studio: StudioSession,
  tier: HostingTier,
  projectId: string,
): Promise<HostedSource | null> {
  if (!z.uuid().safeParse(projectId).success) return null;
  if (tier === "kit") {
    const store = studioStore(studio.app, studio.session);
    const project = await store.getProject(projectId);
    if (project?.workspaceId !== studio.session.workspaceId) return null;
    const head = await store.headVersion(projectId);
    return { tier, projectId, name: project.name, headVersionId: head?.id ?? null, eligible: true };
  }
  const project = await codeProjectStore(studio.app, studio.session).getProject(projectId);
  if (project?.workspaceId !== studio.session.workspaceId) return null;
  return {
    tier,
    projectId,
    name: project.name,
    headVersionId: project.headVersionId,
    eligible: DEPLOY_KIND_BY_TEMPLATE[project.templateId] === "static",
  };
}

async function loadVersion(
  studio: StudioSession,
  source: HostedSource,
  versionId: string,
): Promise<HostedVersion | null> {
  if (source.tier === "kit") {
    const version = await studioStore(studio.app, studio.session).getVersion(
      source.projectId,
      versionId,
    );
    return version === null
      ? null
      : {
          id: version.id,
          number: version.number,
          approved: isApprovedVersion("kit", version.status),
        };
  }
  const loaded = await codeProjectStore(studio.app, studio.session).getVersion(
    source.projectId,
    versionId,
  );
  return loaded === null
    ? null
    : {
        id: loaded.version.id,
        number: loaded.version.number,
        approved: isApprovedVersion("code", loaded.version.status),
      };
}

async function buildFiles(
  studio: StudioSession,
  projectId: string,
  versionId: string,
): Promise<BuildFile[] | null> {
  kitCompiler ??= createKitCompiler();
  const result = await collectStaticBuild(
    {
      studio: studioStore(studio.app, studio.session),
      compiler: kitCompiler,
      ...(isDbCodeStoreReady() ? { code: codeProjectStore(studio.app, studio.session) } : {}),
    },
    projectId,
    versionId,
  );
  return result.ok ? result.files : null;
}

interface Refusal {
  ok: false;
  status: number;
  code: Exclude<Parameters<typeof studioError>[1], "scan_blocked">;
  message: string;
}

interface Blocked {
  ok: false;
  status: 422;
  code: "scan_blocked";
  message: string;
  findings: readonly { path: string; evidence: string }[];
}

function refusal(status: number, code: Refusal["code"], message: string): Refusal {
  return { ok: false, status, code, message };
}

function storeRefusal(error: unknown): Refusal | null {
  if (!(error instanceof HostedStoreError)) return null;
  if (error.code === "limit")
    return refusal(429, "limit_reached", hostedLimitMessage(error.message) ?? error.message);
  if (error.code === "suspended") return refusal(403, "not_authorised", HOSTED_APP_COPY.suspended);
  if (error.code === "exists")
    return refusal(409, "invalid_request", "This project is already hosted.");
  if (error.code === "address")
    return refusal(
      400,
      "invalid_request",
      "Delegate could not tell which network this request came from, and hosting needs it for its fair-use caps. Nothing was deployed.",
    );
  return refusal(404, "not_found", "That project is not in this workspace.");
}

function vercelRefusal(error: unknown): Refusal | null {
  if (error instanceof VercelApiError) {
    if (error.code === "rate_limited")
      return refusal(
        429,
        "rate_limited",
        `Vercel is rate limiting Delegate's hosting account right now: ${error.message}`,
      );
    if (error.code === "unauthorized" || error.code === "forbidden")
      return refusal(
        502,
        "hosting_refused",
        "Vercel refused Delegate's hosting token. The owner needs to set a new one.",
      );
    return refusal(502, "hosting_refused", error.message);
  }
  if (error instanceof DeployError || error instanceof DeployBundleError)
    return refusal(409, "invalid_request", error.message);
  return null;
}

function blockedSummary(findings: readonly { rule: string; path: string; evidence: string }[]) {
  const first = findings[0];
  return first === undefined
    ? HOSTED_APP_COPY.blocked
    : `${HOSTED_APP_COPY.blocked} ${first.path}: ${first.evidence} (${first.rule}).`;
}

interface DeployContext {
  studio: StudioSession;
  source: HostedSource;
  store: DbHostedAppStore;
  client: VercelClient;
}

type DeployOutcome =
  { ok: true; app: HostedAppRecord; deploy: HostedDeploy | null } | Refusal | Blocked;

async function deployVersion(
  runtime: HostedRuntime,
  context: DeployContext,
  versionId: string,
  trigger: HostedDeployTrigger,
  address: string,
): Promise<DeployOutcome> {
  const { studio, source, store, client } = context;
  const version = await loadVersion(studio, source, versionId);
  if (version === null) return refusal(404, "not_found", "That version is not in this project.");
  if (!version.approved) return refusal(409, "invalid_request", HOSTED_APP_COPY.notApproved);
  const files = await buildFiles(studio, source.projectId, version.id);
  if (files === null) return refusal(409, "invalid_request", HOSTED_APP_COPY.noBuild);
  const scan = scanHostedFiles(files, { ownAuthPath: `/api/data/v1/${source.projectId}` });
  const existing = await store.byProject(source.projectId);
  if (scan.verdict !== "publish") {
    const message = blockedSummary(scan.findings);
    if (existing !== null && trigger !== "host")
      await store
        .beginDeploy({
          appId: existing.app.id,
          versionId: version.id,
          versionNumber: version.number,
          trigger,
          address,
          blockedReason: message,
        })
        .catch(() => null);
    return { ok: false, status: 422, code: "scan_blocked", message, findings: scan.findings };
  }
  let record = existing;
  try {
    const project =
      record !== null && record.vercelProjectId !== null
        ? { id: record.vercelProjectId, name: record.app.name }
        : await provisionHostedProject(client, {
            projectName: source.name,
            suffix: runtime.nameSuffix ?? suffix,
            reserve: async (name) => {
              try {
                record =
                  record === null
                    ? await store.create({
                        projectId: source.projectId,
                        tier: source.tier,
                        name,
                        address,
                      })
                    : ((await store.update(record.app.id, { name })) ?? record);
                return true;
              } catch (error) {
                if (error instanceof HostedStoreError && error.code === "name_taken") return false;
                throw error;
              }
            },
          });
    if (record === null) return refusal(404, "not_found", "That project is not in this workspace.");
    const appId = record.app.id;
    if (record.vercelProjectId === null)
      record = (await store.update(appId, { vercelProjectId: project.id })) ?? record;
    const deploy = await store.beginDeploy({
      appId,
      versionId: version.id,
      versionNumber: version.number,
      trigger,
      address,
      blockedReason: null,
    });
    if (deploy === null) return { ok: true, app: record, deploy: null };
    await store.update(appId, { status: "deploying", lastError: null });
    try {
      const outcome = await deployHostedApp(
        client,
        {
          project,
          bundle: hostedBundle(files, {
            reportUrl: reportUrl(runtime.env, appId),
            homeUrl: origin(runtime.env),
            connectOrigins: [origin(runtime.env)],
            siteUrl: hostedAppUrl(project.name),
            beaconUrl: beaconUrl(origin(runtime.env), source.projectId),
          }),
          meta: {
            delegateProjectId: source.projectId,
            delegateVersionId: version.id,
            delegateVersion: String(version.number),
          },
        },
        runtime.hostedWaits ?? DEFAULT_WAITS,
      );
      const updated = await store.updateDeploy(deploy.id, {
        status: outcome.status,
        deploymentId: outcome.deploymentId,
        url: outcome.url,
        error: outcome.error,
      });
      const app = await store.update(appId, {
        status:
          outcome.status === "failed"
            ? "failed"
            : outcome.status === "ready"
              ? "live"
              : "deploying",
        deploymentId: outcome.deploymentId,
        lastError: outcome.error,
        ...(outcome.status === "ready"
          ? {
              url: outcome.url,
              versionId: version.id,
              versionNumber: version.number,
              deployed: true,
            }
          : {}),
      });
      return { ok: true, app: app ?? record, deploy: updated ?? deploy };
    } catch (error) {
      const message =
        error instanceof VercelApiError ||
        error instanceof DeployError ||
        error instanceof DeployBundleError
          ? error.message.slice(0, 500)
          : "The deploy stopped because of an unexpected error.";
      const failed = await store.updateDeploy(deploy.id, { status: "failed", error: message });
      const app = await store.update(appId, {
        status: record.app.url === null ? "failed" : "live",
        lastError: message,
      });
      return { ok: true, app: app ?? record, deploy: failed ?? deploy };
    }
  } catch (error) {
    const known = storeRefusal(error) ?? vercelRefusal(error);
    if (known === null) throw error;
    if (record !== null && record.app.url === null && record.app.status === "deploying")
      await store
        .update(record.app.id, { status: "failed", lastError: known.message })
        .catch(() => null);
    return known;
  }
}

async function rollbackTo(
  runtime: HostedRuntime,
  context: DeployContext,
  record: HostedAppRecord,
  versionId: string,
  address: string,
): Promise<DeployOutcome> {
  const { studio, source, store, client } = context;
  const version = await loadVersion(studio, source, versionId);
  if (version === null) return refusal(404, "not_found", "That version is not in this project.");
  if (!version.approved) return refusal(409, "invalid_request", HOSTED_APP_COPY.notApproved);
  const earlier = (await store.listDeploys(record.app.id)).find(
    (deploy) =>
      deploy.versionId === versionId && deploy.status === "ready" && deploy.deploymentId !== null,
  );
  const deploymentId = earlier?.deploymentId ?? null;
  if (earlier === undefined || deploymentId === null || record.vercelProjectId === null)
    return deployVersion(runtime, context, versionId, "rollback", address);
  const deploy = await store.beginDeploy({
    appId: record.app.id,
    versionId,
    versionNumber: version.number,
    trigger: "rollback",
    address,
    blockedReason: null,
  });
  if (deploy === null) return { ok: true, app: record, deploy: null };
  try {
    await client.promote(record.vercelProjectId, deploymentId);
  } catch (error) {
    const message =
      error instanceof VercelApiError
        ? error.message.slice(0, 500)
        : "The rollback stopped because of an unexpected error.";
    const failed = await store.updateDeploy(deploy.id, { status: "failed", error: message });
    const app = await store.update(record.app.id, { lastError: message });
    return { ok: true, app: app ?? record, deploy: failed ?? deploy };
  }
  const url = record.app.url ?? earlier.url;
  const done = await store.updateDeploy(deploy.id, {
    status: "ready",
    deploymentId,
    url,
    error: null,
  });
  const app = await store.update(record.app.id, {
    status: "live",
    deploymentId,
    lastError: null,
    url,
    versionId,
    versionNumber: version.number,
    deployed: true,
  });
  return { ok: true, app: app ?? record, deploy: done ?? deploy };
}

async function refreshActive(
  store: DbHostedAppStore,
  client: VercelClient | null,
  record: HostedAppRecord,
  deploys: HostedDeploy[],
): Promise<{ record: HostedAppRecord; deploys: HostedDeploy[] }> {
  const active = deploys.find(
    (deploy) =>
      (deploy.status === "building" || deploy.status === "uploading") &&
      deploy.deploymentId !== null,
  );
  if (
    client === null ||
    active === undefined ||
    active.deploymentId === null ||
    record.app.status === "suspended"
  )
    return { record, deploys };
  const outcome = await refreshHostedDeploy(client, record.app.name, active.deploymentId).catch(
    () => null,
  );
  if (outcome === null || outcome.status === "building") return { record, deploys };
  const updated = await store.updateDeploy(active.id, {
    status: outcome.status,
    url: outcome.url,
    error: outcome.error,
  });
  const app =
    record.app.status === "claimed"
      ? record
      : await store.update(record.app.id, {
          status: outcome.status === "ready" ? "live" : record.app.url === null ? "failed" : "live",
          lastError: outcome.error,
          ...(outcome.status === "ready"
            ? {
                url: outcome.url,
                versionId: active.versionId,
                versionNumber: active.versionNumber,
                deployed: true,
              }
            : {}),
        });
  return {
    record: app ?? record,
    deploys: deploys.map((deploy) => (deploy.id === active.id ? (updated ?? deploy) : deploy)),
  };
}

async function reconcileClaim(
  studio: StudioSession,
  client: VercelClient | null,
  record: HostedAppRecord,
): Promise<HostedAppRecord> {
  const issued = record.app.claimIssuedAt;
  if (
    client === null ||
    issued === null ||
    record.vercelProjectId === null ||
    (record.app.status !== "live" && record.app.status !== "failed") ||
    Date.now() - new Date(issued).getTime() > (HOSTED_APP_LIMITS.claimHours + 1) * 3_600_000
  )
    return record;
  const found = await client.findProject(record.vercelProjectId).catch(() => undefined);
  if (found !== null) return record;
  await markHostedAppClaimed(studio.app.db, record.app.id);
  return (await hostedStore(studio.app, studio.session).byId(record.app.id)) ?? record;
}

async function linkClaimedTarget(studio: StudioSession, record: HostedAppRecord): Promise<void> {
  if (record.app.status !== "claimed" || record.vercelProjectId === null) return;
  const deploys = createDbDeployStore(studio.app.db, studio.session);
  const target = await deploys.ensureTarget(record.app.projectId, record.app.tier);
  if (target.providerProjectId === null)
    await deploys.linkTarget(record.app.projectId, record.vercelProjectId, record.app.name);
}

async function hostedState(
  deps: HostedAppDeps,
  studio: StudioSession,
  source: HostedSource,
  withLogs: boolean,
): Promise<HostedAppState> {
  const store = hostedStore(studio.app, studio.session);
  const client = hostingClient(deps);
  let record = await store.byProject(source.projectId);
  let deploys: HostedDeploy[] = [];
  let logs: LogLine[] = [];
  if (record !== null) {
    deploys = await store.listDeploys(record.app.id);
    ({ record, deploys } = await refreshActive(store, client, record, deploys));
    record = await reconcileClaim(studio, client, record);
    await linkClaimedTarget(studio, record).catch(() => undefined);
    const latest = deploys.find((deploy) => deploy.deploymentId !== null);
    if (
      withLogs &&
      client !== null &&
      latest !== undefined &&
      latest.deploymentId !== null &&
      record.app.status !== "claimed"
    )
      logs = buildLogLines(await client.deploymentEvents(latest.deploymentId).catch(() => [])).map(
        (line) => ({ at: line.at, stream: line.stream, text: line.text }),
      );
  }
  const head =
    source.headVersionId === null ? null : await loadVersion(studio, source, source.headVersionId);
  return {
    available: client !== null,
    eligible: source.eligible,
    ineligibleReason: source.eligible ? null : HOSTED_APP_COPY.notStatic,
    address: hostedAppUrl(record?.app.name ?? hostedAppName(source.name, null)),
    head: head === null ? null : { id: head.id, number: head.number, approved: head.approved },
    app: record?.app ?? null,
    deploys,
    logs,
  };
}

function failure(studio: StudioSession, outcome: Refusal | Blocked): Response {
  if (outcome.code === "scan_blocked")
    return studioError(422, "scan_blocked", outcome.message, {
      headers: studio.headers,
      issues: outcome.findings
        .slice(0, 20)
        .map((finding) => `${finding.path}: ${finding.evidence}`),
    });
  return studioError(outcome.status, outcome.code, outcome.message, { headers: studio.headers });
}

const DomainBodySchema = z.strictObject({ name: DomainNameSchema });
const HostBodySchema = z.strictObject({ versionId: z.uuid().optional() });

export async function handleHostedApp(
  request: Request,
  deps: HostedAppDeps,
  params: { tier: string; id: string; rest: readonly string[] },
): Promise<Response> {
  const off = guardStudio(deps.env, "hosting") ?? guardStudio(deps.env, "hostedApps");
  if (off !== null) return off;
  const method = request.method.toUpperCase();
  const tier = z.enum(["kit", "code"]).safeParse(params.tier);
  const studio = await studioSession(request, deps.api, { write: method !== "GET", tokens: false });
  if (studio instanceof Response) return studio;
  const notFound = () =>
    studioError(404, "not_found", "That project is not in this workspace.", {
      headers: studio.headers,
    });
  if (!tier.success || (tier.data === "code" && !isStudioEnabled(deps.env, "codeTier")))
    return notFound();
  const source = await loadSource(studio, tier.data, params.id);
  if (source === null) return notFound();
  const route = params.rest;
  const url = new URL(request.url);
  try {
    if (route.length === 0 && method === "GET")
      return json(
        studio.headers,
        await hostedState(deps, studio, source, url.searchParams.get("logs") === "1"),
      );
    const client = hostingClient(deps);
    if (client === null)
      return studioError(503, "hosting_not_set_up", HOSTED_APP_COPY.notSetUp, {
        headers: studio.headers,
      });
    const store = hostedStore(studio.app, studio.session);
    if (route.length === 0 && method === "POST") {
      if (!source.eligible)
        return studioError(409, "static_only", HOSTED_APP_COPY.notStatic, {
          headers: studio.headers,
        });
      const existing = await store.byProject(source.projectId);
      if (existing?.app.status === "suspended")
        return studioError(403, "not_authorised", HOSTED_APP_COPY.suspended, {
          headers: studio.headers,
        });
      if (existing?.app.status === "claimed")
        return studioError(409, "invalid_request", HOSTED_APP_COPY.claimed, {
          headers: studio.headers,
        });
      const body = HostBodySchema.safeParse(await readBody(request));
      if (!body.success)
        return studioError(400, "invalid_request", "Name the version to host by its id.", {
          headers: studio.headers,
        });
      const versionId = body.data.versionId ?? source.headVersionId;
      if (versionId === null) return notFound();
      const context = { studio, source, store, client };
      const address = studioClientAddress(request);
      const outcome =
        existing !== null && versionId !== source.headVersionId
          ? await rollbackTo(deps, context, existing, versionId, address)
          : await deployVersion(
              deps,
              context,
              versionId,
              existing === null ? "host" : "manual",
              address,
            );
      if (!outcome.ok) return failure(studio, outcome);
      return json(studio.headers, await hostedState(deps, studio, source, true), 201);
    }
    const record = await store.byProject(source.projectId);
    if (record === null) return notFound();
    if (route.length === 0 && method === "DELETE") {
      if (record.app.status === "suspended")
        return studioError(403, "not_authorised", HOSTED_APP_COPY.suspended, {
          headers: studio.headers,
        });
      if (record.app.status !== "claimed" && record.vercelProjectId !== null)
        await client.deleteProject(record.vercelProjectId);
      await store.unhost(record.app.id);
      await createDbProjectDataStore(studio.app.db, { userId: studio.session.userId }).syncDomains(
        source.projectId,
        "hosted",
        [],
      );
      return json(studio.headers, await hostedState(deps, studio, source, false));
    }
    if (route[0] === "claim" && route.length === 1 && method === "POST")
      return await claimRoute(deps, studio, client, store, record);
    if (route[0] === "domains")
      return await domainRoute(studio, client, record, method, route, request);
    return notFound();
  } catch (error) {
    const known = storeRefusal(error) ?? vercelRefusal(error);
    if (known !== null) return failure(studio, known);
    throw error;
  }
}

async function claimRoute(
  deps: HostedAppDeps,
  studio: StudioSession,
  client: VercelClient,
  store: DbHostedAppStore,
  record: HostedAppRecord,
): Promise<Response> {
  if (studio.via !== "cookie")
    return studioError(403, "not_authorised", "A claim link is only made for a browser session.", {
      headers: studio.headers,
    });
  if (
    record.vercelProjectId === null ||
    (record.app.status !== "live" && record.app.status !== "failed")
  )
    return studioError(
      409,
      "invalid_request",
      "Only an app that is hosted by Delegate can be claimed.",
      {
        headers: studio.headers,
      },
    );
  const box = secretBoxFromEnv(deps.env);
  if (box === null)
    return studioError(503, "not_available", HOSTED_APP_COPY.encryption, {
      headers: studio.headers,
    });
  const secret = randomBytes(32).toString("hex");
  const issuedAt = await store.setClaim(
    record.app.id,
    box.seal(secret, `${CLAIM_CONTEXT}${record.app.id}`),
  );
  if (issuedAt === null)
    return studioError(
      409,
      "invalid_request",
      "Only an app that is hosted by Delegate can be claimed.",
      {
        headers: studio.headers,
      },
    );
  const callback = new URL(TRANSFER_HOOK_PATH, origin(deps.env));
  callback.searchParams.set("app", record.app.id);
  const code = await client.createTransferRequest(record.vercelProjectId, {
    callbackUrl: callback.toString(),
    callbackSecret: secret,
  });
  const returnUrl = `${origin(deps.env)}/studio/${record.app.projectId}`;
  return json(studio.headers, {
    claimUrl: vercelClaimUrl(code, returnUrl),
    expiresAt: new Date(
      new Date(issuedAt).getTime() + HOSTED_APP_LIMITS.claimHours * 3_600_000,
    ).toISOString(),
  });
}

async function domainRoute(
  studio: StudioSession,
  client: VercelClient,
  record: HostedAppRecord,
  method: string,
  route: readonly string[],
  request: Request,
): Promise<Response> {
  const projectId = record.vercelProjectId;
  if (projectId === null || (record.app.status !== "live" && record.app.status !== "failed"))
    return studioError(409, "invalid_request", "Host this project before adding a domain.", {
      headers: studio.headers,
    });
  const own = (name: string) =>
    name === `${record.app.name}.vercel.app` || name.endsWith(".vercel.app");
  const list = async () => {
    const listed = await client.listDomains(projectId);
    const synced = await createDbProjectDataStore(studio.app.db, {
      userId: studio.session.userId,
    }).syncDomains(record.app.projectId, "hosted", trustedDomains(listed));
    if (!synced.ok) throw new Error(synced.message);
    const domains = listed.filter((domain) => !own(domain.name));
    return json(studio.headers, {
      defaultUrl: record.app.url,
      domains: await Promise.all(
        domains
          .slice(0, HOSTED_APP_LIMITS.customDomainsPerApp)
          .map((domain) => describeDomain(client, projectId, domain)),
      ),
    });
  };
  if (route.length === 1 && method === "GET") return list();
  if (route.length === 1 && method === "POST") {
    const parsed = DomainBodySchema.safeParse(await readBody(request));
    if (!parsed.success)
      return studioError(
        400,
        "invalid_request",
        parsed.error.issues[0]?.message ?? "The domain is not valid.",
        {
          headers: studio.headers,
        },
      );
    const current = (await client.listDomains(projectId)).filter((domain) => !own(domain.name));
    if (current.length >= HOSTED_APP_LIMITS.customDomainsPerApp)
      return studioError(
        429,
        "limit_reached",
        `A hosted app can have at most ${String(HOSTED_APP_LIMITS.customDomainsPerApp)} custom domains. Remove one to add another.`,
        { headers: studio.headers },
      );
    await client.addDomain(projectId, parsed.data.name);
    return list();
  }
  const name = DomainNameSchema.safeParse(route[1] ?? "");
  if (!name.success)
    return studioError(400, "invalid_request", "The domain is not valid.", {
      headers: studio.headers,
    });
  if (route.length === 3 && route[2] === "verify" && method === "POST") {
    await client.verifyDomain(projectId, name.data).catch((error: unknown) => {
      if (error instanceof VercelApiError && error.code === "invalid") return null;
      throw error;
    });
    return list();
  }
  if (route.length === 2 && method === "DELETE") {
    await client.removeDomain(projectId, name.data);
    return list();
  }
  return studioError(404, "not_found", "That project is not in this workspace.", {
    headers: studio.headers,
  });
}

export function trustedDomains(
  domains: readonly { name: string; verified: boolean }[],
): { host: string; verified: boolean }[] {
  return domains
    .map((domain) => ({ host: domain.name.toLowerCase(), verified: domain.verified }))
    .filter((domain) => DomainNameSchema.safeParse(domain.host).success)
    .slice(0, 50);
}

export async function autoRedeployHosted(
  runtime: HostedRuntime,
  app: AppDatabase,
  session: GuestSession,
  tier: HostingTier,
  projectId: string,
): Promise<HostedDeploy | null> {
  if (!isStudioEnabled(runtime.env, "hosting") || !isStudioEnabled(runtime.env, "hostedApps"))
    return null;
  const client = hostingClient(runtime);
  if (client === null) return null;
  const store = hostedStore(app, session);
  const record = await store.byProject(projectId);
  if (record === null || (record.app.status !== "live" && record.app.status !== "failed"))
    return null;
  const studio: StudioSession = { app, session, via: "cookie", headers: {} };
  const source = await loadSource(studio, tier, projectId);
  if (source?.eligible !== true || source.headVersionId === null) return null;
  if (source.headVersionId === record.app.versionId) return null;
  const headVersionId = source.headVersionId;
  const deploys = await store.listDeploys(record.app.id);
  if (deploys.some((deploy) => deploy.versionId === headVersionId)) return null;
  const version = await loadVersion(studio, source, headVersionId);
  if (version?.approved !== true) return null;
  const outcome = await deployVersion(
    runtime,
    { studio, source, store, client },
    version.id,
    "auto",
    "",
  );
  return outcome.ok ? outcome.deploy : null;
}

export async function removeHostedAppsForErasure(
  runtime: Pick<HostedRuntime, "env" | "fetchImpl">,
  app: AppDatabase,
  session: GuestSession,
): Promise<number> {
  const records = (await hostedStore(app, session).listWorkspace()).filter(
    (record) => record.app.status !== "claimed" && record.vercelProjectId !== null,
  );
  if (records.length === 0) return 0;
  const client = hostingClient(runtime);
  if (client === null) return 0;
  let removed = 0;
  for (const record of records)
    if (record.vercelProjectId !== null && (await client.deleteProject(record.vercelProjectId)))
      removed += 1;
  return removed;
}

export async function removeHostedAppForProject(
  runtime: Pick<HostedRuntime, "env" | "fetchImpl">,
  app: AppDatabase,
  session: GuestSession,
  projectId: string,
): Promise<void> {
  const record = await hostedStore(app, session).byProject(projectId);
  if (record === null || record.app.status === "claimed" || record.vercelProjectId === null) return;
  const client = hostingClient(runtime);
  if (client === null) return;
  await client.deleteProject(record.vercelProjectId);
}

export interface HostedPublicDeps {
  api: Pick<ApiDeps, "app">;
  env: Env;
  fetchImpl?: typeof fetch;
}

export async function handleReportHostedApp(
  request: Request,
  appId: string,
  deps: HostedPublicDeps,
): Promise<Response> {
  const off = guardStudio(deps.env, "hostedApps");
  if (off !== null) return off;
  if (!isSameOrigin(request))
    return studioError(403, "forbidden_origin", "Reports are sent from Delegate's report page.");
  if (!z.uuid().safeParse(appId).success)
    return studioError(404, "not_found", "This hosted app is not known.");
  const parsed = ReportRequestSchema.safeParse(await readBody(request));
  if (!parsed.success) return studioError(400, "invalid_request", "Pick a reason for the report.");
  const app = await deps.api.app();
  const outcome = await reportHostedApp(app.db, {
    appId,
    reporter: studioClientAddress(request),
    reason: parsed.data.reason,
    ...(parsed.data.note === undefined || parsed.data.note === ""
      ? {}
      : { note: parsed.data.note }),
  });
  if (outcome.limited)
    return studioError(429, "rate_limited", "You have sent the most reports allowed for today.");
  let offline = false;
  if (outcome.suspended && outcome.vercelProjectId !== null) {
    const client = hostingClient(deps);
    if (client !== null)
      offline = await suspendHostedProject(client, outcome.vercelProjectId)
        .then(() => true)
        .catch(() => false);
  }
  return json(
    {},
    {
      recorded: outcome.recorded,
      suspended: outcome.suspended,
      offline,
      message: outcome.suspended
        ? "Thanks. The report was recorded, and after reports from three people this app is now offline."
        : "Thanks. The report was recorded. After reports from three different people the app goes offline.",
    },
    202,
  );
}

export async function handleHostingTransferHook(
  request: Request,
  deps: HostedPublicDeps,
): Promise<Response> {
  const off = guardStudio(deps.env, "hostedApps");
  if (off !== null) return off;
  const appId = new URL(request.url).searchParams.get("app") ?? "";
  if (!z.uuid().safeParse(appId).success)
    return studioError(404, "not_found", "This hosted app is not known.");
  const raw = await request.text().catch(() => "");
  if (raw.length > MAX_HOOK_BYTES)
    return studioError(400, "invalid_request", "The callback body is too large.");
  const box = secretBoxFromEnv(deps.env);
  const app = await deps.api.app();
  const stored = box === null ? null : await hostedClaimSecret(app.db, appId);
  const secret = (() => {
    if (stored === null || box === null) return null;
    try {
      return box.open(stored.sealed, `${CLAIM_CONTEXT}${appId}`);
    } catch {
      return null;
    }
  })();
  const signature =
    request.headers.get("x-vercel-signature") ?? request.headers.get("x-vercel-signature-256");
  if (secret === null || !verifyTransferSignature(secret, raw, signature))
    return studioError(401, "not_authorised", "The callback signature is not valid.");
  const claimed = await markHostedAppClaimed(app.db, appId);
  return json({}, { ok: true, claimed });
}

export async function resolveHostedAppForReport(
  app: AppDatabase,
  appId: string,
): Promise<{ name: string; url: string | null; status: string } | null> {
  return resolveHostedApp(app.db, appId);
}
