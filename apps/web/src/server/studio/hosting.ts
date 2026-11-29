import { createServer } from "node:net";

import { createAppServicesStore, createDbProjectDataStore } from "@delegate/db/studio-data";
import { getProjectSettings } from "@delegate/db/studio-settings";
import {
  createDbDeployStore,
  DeployStoreError,
  type DbDeployStore,
} from "@delegate/db/studio-deploys";
import {
  DEPLOY_KIND_BY_TEMPLATE,
  DeployBundleError,
  DeployError,
  SandboxUnavailableError,
  VERCEL_API_HOSTS,
  VercelApiError,
  buildLogLines,
  createPinnedFetch,
  createSandboxProvider,
  createVercelClient,
  deployBundle,
  describeDomain,
  hostAllowlistFetch,
  livePreviewState,
  loadCodeTemplates,
  redeploy,
  refreshDeploy,
  rollback,
  sandboxKindFor,
  startDeploy,
  startLivePreview,
  stopLivePreview,
  systemResolveDns,
  withBeacon,
  type DeployKind,
  type LivePreviewPlan,
  type HostedWaits,
  type SandboxProvider,
  type SourceFile,
  type VercelClient,
} from "@delegate/runtime/server";
import {
  DATA_CLIENT_TEMPLATES,
  DATA_ENV,
  DomainNameSchema,
  EXPORT_ONLY_PATHS,
  HOSTED_PREVIEW_MS,
  HOSTING_COPY,
  SANDBOX_CPU,
  SANDBOX_INSTALL_COMMAND,
  VercelTokenSchema,
  cpuMsCharged,
  deployProjectName,
  isApprovedVersion,
  loadDatasetTables,
  previewEnvValue,
  type CodeTemplateId,
  type DeployRecord,
  type DeployTrigger,
  type HostingConnection,
  type HostingTier,
  type LogLine,
  type ProjectEnvSource,
  type ProjectHosting,
} from "@delegate/studio";
import { createKitCompiler } from "@delegate/studio-kit";
import { z } from "zod";

import { isStudioEnabled } from "@/flags";
import { deploymentOrigin } from "@/lib/public-host";

import type { ApiDeps } from "../api";
import type { AppDatabase } from "../db";
import { secretBoxFromEnv, type SecretBox } from "../secrets";
import type { GuestSession } from "../session";
import { codeProjectStore, sandboxMeter } from "./code-store";
import { projectEnv } from "./data/secrets";
import { beaconUrl } from "./analytics";
import { tenantOf } from "./guidance";
import { autoRedeployHosted, handleHostedApp, trustedDomains } from "./hosted-apps";
import { guardStudio, studioError, studioSession, type StudioSession } from "./http";
import { studioStore } from "./store";

type Env = Record<string, string | undefined>;

export interface HostingDeps {
  api: Pick<ApiDeps, "app" | "secret" | "production" | "schedule">;
  env: Env;
  projectEnv: ProjectEnvSource;
  fetchImpl?: typeof fetch;
  sandboxes?: () => SandboxProvider;
  now?: () => Date;
  hostedWaits?: HostedWaits;
  nameSuffix?: () => string;
}

export const noProjectEnv: ProjectEnvSource = () => Promise.resolve({});

export function defaultProjectEnv(
  app: () => Promise<AppDatabase>,
  env: Env = process.env,
): ProjectEnvSource {
  return async (projectId, userId) => ({
    ...(await projectEnv(projectId, { app: await app(), userId, box: secretBoxFromEnv(env) })),
  });
}

export type HostingRuntime = Pick<
  HostingDeps,
  "env" | "projectEnv" | "fetchImpl" | "hostedWaits" | "nameSuffix"
>;

const PRIVATE = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };
const TOKEN_CONTEXT = "hosting:vercel:";
const HISTORY_LIMIT = 20;
const RUNTIME_LOG_WINDOW_MS = 4_000;
const SETUP_INSTALL_MS = 120_000;

export const HOSTING_API_COPY = {
  notFound: "That project or version is not in this workspace.",
  notConnected: "Connect your Vercel account first, in Settings, Hosting or in this panel.",
  notApproved: "Only a version whose checks passed can be deployed.",
  noBuild: "This version has no saved build to deploy yet. Build it again, then deploy.",
  encryption:
    "Hosting cannot be connected because DELEGATE_ENCRYPTION_KEY is not set on this deployment.",
  notDeployable: HOSTING_COPY.notDeployable,
  previewNotNeeded: "This project already previews in place, so it needs no sandbox.",
  previewBusy: "A live preview for this project is already starting or running.",
  sandboxQuota:
    "Delegate's shared preview sandbox time is used up for now. Try again later, or deploy to your own Vercel account.",
} as const;

let kitCompiler: ReturnType<typeof createKitCompiler> | undefined;
let templates: ReturnType<typeof loadCodeTemplates> | undefined;

function json(headers: Record<string, string>, body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { ...PRIVATE, ...headers } });
}

function guarded(env: Env): Response | null {
  return guardStudio(env, "hosting");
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

function invalid(studio: StudioSession, error: z.ZodError): Response {
  return studioError(
    400,
    "invalid_request",
    error.issues[0]?.message ?? "The request is not valid.",
    {
      headers: studio.headers,
    },
  );
}

export function vercelFetch(deps: Pick<HostingDeps, "fetchImpl">): typeof fetch {
  return hostAllowlistFetch(
    VERCEL_API_HOSTS,
    deps.fetchImpl ?? createPinnedFetch(systemResolveDns),
  );
}

function deployStore(app: AppDatabase, session: GuestSession): DbDeployStore {
  return createDbDeployStore(app.db, session);
}

function keyTail(token: string): string {
  return token.slice(-4);
}

function upstreamError(studio: StudioSession, error: unknown): Response {
  if (error instanceof VercelApiError) {
    const status = error.code === "rate_limited" ? 429 : error.code === "not_found" ? 404 : 502;
    const message =
      error.code === "unauthorized" || error.code === "forbidden"
        ? `Vercel refused the saved token: ${error.message} Connect a new token in Settings, Hosting.`
        : error.message;
    return studioError(status, "hosting_refused", message, { headers: studio.headers });
  }
  if (error instanceof DeployError || error instanceof DeployBundleError)
    return studioError(409, "invalid_request", error.message, { headers: studio.headers });
  if (error instanceof DeployStoreError)
    return studioError(
      error.code === "forbidden" ? 403 : 404,
      error.code === "forbidden" ? "not_authorised" : "not_found",
      error.message,
      {
        headers: studio.headers,
      },
    );
  if (error instanceof SandboxUnavailableError)
    return studioError(503, "sandbox_unavailable", error.message, { headers: studio.headers });
  throw error;
}

async function connectedClient(
  deps: HostingRuntime,
  store: DbDeployStore,
  workspaceId: string,
): Promise<{ client: VercelClient; connection: HostingConnection; token: string } | null> {
  const box = secretBoxFromEnv(deps.env);
  if (box === null) return null;
  const [sealed, connection] = await Promise.all([store.sealedToken(), store.connection()]);
  if (sealed === null || connection === null) return null;
  const token = box.open(sealed, `${TOKEN_CONTEXT}${workspaceId}`);
  return {
    client: createVercelClient({ token, teamId: connection.teamId, fetchImpl: vercelFetch(deps) }),
    connection,
    token,
  };
}

export async function handleHostingSettings(
  request: Request,
  deps: HostingDeps,
): Promise<Response> {
  const off = guarded(deps.env);
  if (off !== null) return off;
  const studio = await studioSession(request, deps.api, { write: false, tokens: false });
  if (studio instanceof Response) return studio;
  const connection = await deployStore(studio.app, studio.session).connection();
  return json(studio.headers, { available: secretBoxFromEnv(deps.env) !== null, connection });
}

const ConnectSchema = z.strictObject({ token: VercelTokenSchema });

export async function handleConnectHosting(request: Request, deps: HostingDeps): Promise<Response> {
  const off = guarded(deps.env);
  if (off !== null) return off;
  const studio = await studioSession(request, deps.api, { write: true, tokens: false });
  if (studio instanceof Response) return studio;
  const parsed = ConnectSchema.safeParse(await readBody(request));
  if (!parsed.success) return invalid(studio, parsed.error);
  const box: SecretBox | null = secretBoxFromEnv(deps.env);
  if (box === null)
    return studioError(503, "not_available", HOSTING_API_COPY.encryption, {
      headers: studio.headers,
    });
  const token = parsed.data.token;
  try {
    const probe = createVercelClient({ token, teamId: null, fetchImpl: vercelFetch(deps) });
    const user = await probe.getUser();
    const team =
      user.defaultTeamId === null
        ? null
        : await probe.getTeam(user.defaultTeamId).catch(() => null);
    const connection = await deployStore(studio.app, studio.session).saveConnection({
      ciphertext: box.seal(token, `${TOKEN_CONTEXT}${studio.session.workspaceId}`),
      keyTail: keyTail(token),
      accountId: user.id,
      accountName: user.name.slice(0, 200) || user.username,
      username: user.username.slice(0, 100),
      teamId: team?.id ?? user.defaultTeamId,
      teamName: team?.name.slice(0, 200) ?? null,
    });
    return json(studio.headers, { available: true, connection });
  } catch (error) {
    if (
      error instanceof VercelApiError &&
      (error.code === "unauthorized" || error.code === "forbidden")
    )
      return studioError(
        400,
        "hosting_refused",
        "Vercel did not accept this token. Check that it is copied in full and not expired.",
        {
          headers: studio.headers,
        },
      );
    return upstreamError(studio, error);
  }
}

export async function handleDisconnectHosting(
  request: Request,
  deps: HostingDeps,
): Promise<Response> {
  const off = guarded(deps.env);
  if (off !== null) return off;
  const studio = await studioSession(request, deps.api, { write: true, tokens: false });
  if (studio instanceof Response) return studio;
  try {
    await deployStore(studio.app, studio.session).removeConnection();
  } catch (error) {
    return upstreamError(studio, error);
  }
  return json(studio.headers, { available: secretBoxFromEnv(deps.env) !== null, connection: null });
}

interface ProjectInfo {
  tier: HostingTier;
  projectId: string;
  userId: string;
  name: string;
  headVersionId: string | null;
  templateId: CodeTemplateId | null;
}

interface VersionSource {
  versionId: string;
  versionNumber: number;
  approved: boolean;
  deployKind: DeployKind | null;
  files: () => Promise<SourceFile[] | null>;
}

const encoder = new TextEncoder();

async function loadProject(
  studio: StudioSession,
  tier: HostingTier,
  projectId: string,
): Promise<ProjectInfo | null> {
  if (!z.uuid().safeParse(projectId).success) return null;
  if (tier === "kit") {
    const project = await studioStore(studio.app, studio.session).getProject(projectId);
    if (project?.workspaceId !== studio.session.workspaceId) return null;
    const head = await studioStore(studio.app, studio.session).headVersion(projectId);
    return {
      tier,
      projectId,
      userId: studio.session.userId,
      name: project.name,
      headVersionId: head?.id ?? null,
      templateId: null,
    };
  }
  const project = await codeProjectStore(studio.app, studio.session).getProject(projectId);
  if (project?.workspaceId !== studio.session.workspaceId) return null;
  return {
    tier,
    projectId,
    userId: studio.session.userId,
    name: project.name,
    headVersionId: project.headVersionId,
    templateId: project.templateId,
  };
}

async function loadVersion(
  studio: StudioSession,
  project: ProjectInfo,
  versionId: string,
): Promise<VersionSource | null> {
  if (!z.uuid().safeParse(versionId).success) return null;
  if (project.tier === "kit") {
    const store = studioStore(studio.app, studio.session);
    const version = await store.getVersion(project.projectId, versionId);
    if (version === null) return null;
    return {
      versionId: version.id,
      versionNumber: version.number,
      approved: isApprovedVersion("kit", version.status),
      deployKind: "static",
      files: async () => {
        const datasets = await loadDatasetTables(version.spec, (sha) =>
          store.getBlob(project.projectId, sha),
        );
        if (datasets.missing.length > 0) return null;
        kitCompiler ??= createKitCompiler();
        const compiled = kitCompiler.compile(version.spec, "export", { datasets: datasets.tables });
        if (!compiled.ok) return null;
        return compiled.files
          .filter((file) => !(EXPORT_ONLY_PATHS as readonly string[]).includes(file.path))
          .map((file) => ({
            path: file.path,
            bytes:
              file.encoding === "base64"
                ? new Uint8Array(Buffer.from(file.content, "base64"))
                : encoder.encode(file.content),
          }));
      },
    };
  }
  const store = codeProjectStore(studio.app, studio.session);
  const loaded = await store.getVersion(project.projectId, versionId);
  if (loaded === null || project.templateId === null) return null;
  const templateId = project.templateId;
  const deployKind = DEPLOY_KIND_BY_TEMPLATE[templateId];
  return {
    versionId: loaded.version.id,
    versionNumber: loaded.version.number,
    approved: isApprovedVersion("code", loaded.version.status),
    deployKind,
    files: async () => {
      if (deployKind === "static") {
        const build = await store.readBuild(project.projectId, versionId);
        return build === null
          ? null
          : build.map((file) => ({ path: file.path.replace(/^\/+/, ""), bytes: file.bytes }));
      }
      templates ??= loadCodeTemplates();
      return [
        ...templates.archive(templateId).map((file) => ({ path: file.path, bytes: file.bytes })),
        ...loaded.files.map((file) => ({ path: file.path, bytes: encoder.encode(file.content) })),
      ];
    },
  };
}

function previewKindFor(project: ProjectInfo): ProjectHosting["previewKind"] {
  if (project.tier === "kit") return "in_place";
  const kind = project.templateId === null ? null : DEPLOY_KIND_BY_TEMPLATE[project.templateId];
  return kind === null ? "none" : kind === "static" ? "in_place" : "sandbox";
}

async function envFor(
  deps: HostingRuntime,
  project: Pick<ProjectInfo, "projectId" | "userId">,
): Promise<Record<string, string>> {
  const raw = await deps.projectEnv(project.projectId, project.userId);
  return Object.fromEntries(
    Object.entries(raw).filter(
      ([key, value]) => /^[A-Za-z_][A-Za-z0-9_]{0,199}$/.test(key) && typeof value === "string",
    ),
  );
}

interface ProjectContext {
  studio: StudioSession;
  project: ProjectInfo;
  store: DbDeployStore;
}

async function projectContext(
  request: Request,
  deps: HostingDeps,
  tier: string,
  projectId: string,
  write: boolean,
): Promise<ProjectContext | Response> {
  const off = guarded(deps.env);
  if (off !== null) return off;
  const parsedTier = z.enum(["kit", "code"]).safeParse(tier);
  const studio = await studioSession(request, deps.api, { write, tokens: false });
  if (studio instanceof Response) return studio;
  const project = parsedTier.success ? await loadProject(studio, parsedTier.data, projectId) : null;
  if (project === null)
    return studioError(404, "not_found", HOSTING_API_COPY.notFound, { headers: studio.headers });
  if (parsedTier.success && project.tier === "code" && !isStudioEnabled(deps.env, "codeTier"))
    return studioError(404, "not_found", HOSTING_API_COPY.notFound, { headers: studio.headers });
  return { studio, project, store: deployStore(studio.app, studio.session) };
}

async function usesProjectBackend(studio: StudioSession, project: ProjectInfo): Promise<boolean> {
  if (project.templateId === null || !DATA_CLIENT_TEMPLATES.includes(project.templateId))
    return false;
  const tenant = { userId: studio.session.userId };
  const [usage, counts] = await Promise.all([
    createDbProjectDataStore(studio.app.db, tenant).usage(project.projectId),
    createAppServicesStore(studio.app.db, tenant).counts(project.projectId),
  ]);
  return (usage?.tables ?? 0) > 0 || counts.users > 0 || counts.buckets > 0;
}

async function hostingState(deps: HostingDeps, context: ProjectContext): Promise<ProjectHosting> {
  const { project, store, studio } = context;
  const [connection, target, deploys, preview, env, backend] = await Promise.all([
    store.connection(),
    store.target(project.projectId),
    store.listDeploys(project.projectId, HISTORY_LIMIT),
    store.latestPreview(project.projectId),
    envFor(deps, project),
    usesProjectBackend(studio, project),
  ]);
  const head =
    project.headVersionId === null
      ? null
      : await loadVersion(studio, project, project.headVersionId);
  const previewKind = previewKindFor(project);
  return {
    tier: project.tier,
    projectId: project.projectId,
    projectName: project.name,
    deployable: previewKind !== "none",
    previewKind,
    connection,
    target,
    envNames: Object.keys(env).sort(),
    dataEnvMissing: backend && (env[DATA_ENV.key] === undefined || env[DATA_ENV.url] === undefined),
    expiresAt: backend
      ? await createDbProjectDataStore(studio.app.db, {
          userId: studio.session.userId,
        }).expiresAt(project.projectId)
      : null,
    deploys,
    preview,
    head:
      head === null
        ? null
        : { id: head.versionId, number: head.versionNumber, approved: head.approved },
  };
}

async function deployVersion(
  deps: HostingRuntime,
  context: ProjectContext,
  versionId: string,
  trigger: DeployTrigger,
): Promise<{ ok: true; deploy: DeployRecord | null } | { ok: false; response: Response }> {
  const { studio, project, store } = context;
  const fail = (
    status: number,
    code: "not_found" | "invalid_request" | "hosting_not_connected",
    message: string,
  ) => ({
    ok: false as const,
    response: studioError(status, code, message, { headers: studio.headers }),
  });
  const version = await loadVersion(studio, project, versionId);
  if (version === null) return fail(404, "not_found", HOSTING_API_COPY.notFound);
  if (version.deployKind === null)
    return fail(409, "invalid_request", HOSTING_API_COPY.notDeployable);
  if (!version.approved) return fail(409, "invalid_request", HOSTING_API_COPY.notApproved);
  const connected = await connectedClient(deps, store, studio.session.workspaceId);
  if (connected === null) return fail(409, "hosting_not_connected", HOSTING_API_COPY.notConnected);
  const files = await version.files();
  if (files === null) return fail(409, "invalid_request", HOSTING_API_COPY.noBuild);
  const counted =
    version.deployKind === "static" &&
    (await getProjectSettings(studio.app.db, tenantOf(studio.session), project.projectId))
      ?.analytics === true;
  const bundle = deployBundle(
    version.deployKind,
    counted
      ? withBeacon(files, beaconUrl(deploymentOrigin(deps.env), project.projectId), "deploy")
      : files,
  );
  const deploy = await startDeploy(
    { client: connected.client, history: store },
    {
      projectId: project.projectId,
      tier: project.tier,
      projectName: deployProjectName(project.name, project.projectId),
      versionId: version.versionId,
      versionNumber: version.versionNumber,
      trigger,
      bundle,
      env: await envFor(deps, project),
    },
  );
  return { ok: true, deploy };
}

const DeployBodySchema = z.strictObject({ versionId: z.uuid().optional() });
const SettingsBodySchema = z.strictObject({ autoDeploy: z.boolean() });
const DomainBodySchema = z.strictObject({ name: DomainNameSchema });

function eventLines(lines: ReturnType<typeof buildLogLines>): LogLine[] {
  return lines.map((line) => ({ at: line.at, stream: line.stream, text: line.text }));
}

async function linkedProject(
  context: ProjectContext,
): Promise<{ id: string; name: string } | null> {
  const target = await context.store.target(context.project.projectId);
  return target?.providerProjectId === null ||
    target?.providerProjectName === null ||
    target === null
    ? null
    : { id: target.providerProjectId, name: target.providerProjectName };
}

export async function handleProjectHosting(
  request: Request,
  deps: HostingDeps,
  params: { tier: string; id: string; rest: readonly string[] },
): Promise<Response> {
  if (params.rest[0] === "host")
    return handleHostedApp(request, deps, { ...params, rest: params.rest.slice(1) });
  const method = request.method.toUpperCase();
  const write = method !== "GET";
  const context = await projectContext(request, deps, params.tier, params.id, write);
  if (context instanceof Response) return context;
  const { studio, project, store } = context;
  const route = params.rest;
  const notFound = () =>
    studioError(404, "not_found", HOSTING_API_COPY.notFound, { headers: studio.headers });
  try {
    if (route.length === 0 && method === "GET")
      return json(studio.headers, await hostingState(deps, context));
    if (route.length === 0 && method === "PATCH") {
      const parsed = SettingsBodySchema.safeParse(await readBody(request));
      if (!parsed.success) return invalid(studio, parsed.error);
      await store.ensureTarget(project.projectId, project.tier);
      await store.setAutoDeploy(project.projectId, parsed.data.autoDeploy);
      return json(studio.headers, await hostingState(deps, context));
    }
    if (route[0] === "deploys" && route.length === 1 && method === "POST") {
      const parsed = DeployBodySchema.safeParse(await readBody(request));
      if (!parsed.success) return invalid(studio, parsed.error);
      const versionId = parsed.data.versionId ?? project.headVersionId;
      if (versionId === null) return notFound();
      const result = await deployVersion(deps, context, versionId, "manual");
      if (!result.ok) return result.response;
      return json(studio.headers, { deploy: result.deploy }, 201);
    }
    if (route[0] === "deploys" && route[1] !== undefined) {
      if (!z.uuid().safeParse(route[1]).success) return notFound();
      const record = await store.getDeploy(project.projectId, route[1]);
      if (record === null) return notFound();
      const connected = await connectedClient(deps, store, studio.session.workspaceId);
      if (connected === null)
        return studioError(409, "hosting_not_connected", HOSTING_API_COPY.notConnected, {
          headers: studio.headers,
        });
      const linked = await linkedProject(context);
      const deployDeps = { client: connected.client, history: store };
      if (route.length === 2 && method === "GET") {
        const deploy = await refreshDeploy(deployDeps, record);
        const logs =
          deploy.deploymentId === null
            ? []
            : eventLines(
                buildLogLines(await connected.client.deploymentEvents(deploy.deploymentId)),
              );
        return json(studio.headers, { deploy, logs });
      }
      if (route.length === 3 && route[2] === "runtime-logs" && method === "GET") {
        if (record.deploymentId === null || linked === null)
          return json(studio.headers, { logs: [] });
        const logs = await connected.client.runtimeLogs(linked.id, record.deploymentId, {
          maxMs: RUNTIME_LOG_WINDOW_MS,
          maxLines: 200,
        });
        return json(studio.headers, {
          logs: logs.map((log) => ({
            at: log.timestampInMs ?? null,
            stream: log.level === "error" || log.level === "fatal" ? "stderr" : "stdout",
            text: [log.requestMethod, log.requestPath, log.responseStatusCode, log.message]
              .filter((part) => part !== undefined && part !== "")
              .join(" ")
              .slice(0, 2_000),
          })),
        });
      }
      if (linked === null) return notFound();
      if (route.length === 3 && route[2] === "redeploy" && method === "POST") {
        const deploy = await redeploy(deployDeps, {
          projectId: project.projectId,
          tier: project.tier,
          providerProjectId: linked.id,
          providerProjectName: linked.name,
          from: record,
          env: await envFor(deps, project),
        });
        return json(studio.headers, { deploy }, 201);
      }
      if (route.length === 3 && route[2] === "rollback" && method === "POST") {
        const deploy = await rollback(deployDeps, {
          projectId: project.projectId,
          providerProjectId: linked.id,
          to: record,
        });
        return json(studio.headers, { deploy }, 201);
      }
      return notFound();
    }
    if (route[0] === "domains") return await domainRoute(deps, context, method, route, request);
    if (route[0] === "preview" && route.length === 1)
      return await previewRoute(deps, context, method);
    return notFound();
  } catch (error) {
    return upstreamError(studio, error);
  }
}

async function domainRoute(
  deps: HostingDeps,
  context: ProjectContext,
  method: string,
  route: readonly string[],
  request: Request,
): Promise<Response> {
  const { studio, store } = context;
  const connected = await connectedClient(deps, store, studio.session.workspaceId);
  if (connected === null)
    return studioError(409, "hosting_not_connected", HOSTING_API_COPY.notConnected, {
      headers: studio.headers,
    });
  const linked = await linkedProject(context);
  const defaultUrl =
    (await store.listDeploys(context.project.projectId, HISTORY_LIMIT)).find(
      (deploy) => deploy.status === "ready",
    )?.url ?? null;
  if (linked === null) {
    if (method === "GET" && route.length === 1)
      return json(studio.headers, { defaultUrl, domains: [] });
    return studioError(409, "invalid_request", "Deploy this project once before adding a domain.", {
      headers: studio.headers,
    });
  }
  const client = connected.client;
  const list = async () => {
    const listed = await client.listDomains(linked.id);
    const synced = await createDbProjectDataStore(studio.app.db, {
      userId: studio.session.userId,
    }).syncDomains(context.project.projectId, "deploy", trustedDomains(listed));
    if (!synced.ok) throw new Error(synced.message);
    const domains = listed.filter((domain) => !domain.name.endsWith(".vercel.app"));
    return json(studio.headers, {
      defaultUrl,
      domains: await Promise.all(
        domains.slice(0, 50).map((domain) => describeDomain(client, linked.id, domain)),
      ),
    });
  };
  if (route.length === 1 && method === "GET") return list();
  if (route.length === 1 && method === "POST") {
    const parsed = DomainBodySchema.safeParse(await readBody(request));
    if (!parsed.success) return invalid(studio, parsed.error);
    await client.addDomain(linked.id, parsed.data.name);
    return list();
  }
  const name = DomainNameSchema.safeParse(route[1] ?? "");
  if (!name.success) return invalid(studio, name.error);
  if (route.length === 3 && route[2] === "verify" && method === "POST") {
    await client.verifyDomain(linked.id, name.data).catch((error: unknown) => {
      if (error instanceof VercelApiError && error.code === "invalid") return null;
      throw error;
    });
    return list();
  }
  if (route.length === 2 && method === "DELETE") {
    await client.removeDomain(linked.id, name.data);
    return list();
  }
  return studioError(404, "not_found", HOSTING_API_COPY.notFound, { headers: studio.headers });
}

async function freeLocalPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      server.close(() => {
        resolve(port);
      });
    });
  });
}

function allowHosts(env: Readonly<Record<string, string>>): string[] {
  const hosts = new Set<string>();
  for (const value of Object.values(env)) {
    try {
      const url = new URL(value);
      if (
        url.protocol === "https:" ||
        url.protocol === "postgres:" ||
        url.protocol === "postgresql:"
      )
        hosts.add(url.hostname);
    } catch {
      continue;
    }
  }
  return [...hosts].slice(0, 20);
}

async function previewRoute(
  deps: HostingDeps,
  context: ProjectContext,
  method: string,
): Promise<Response> {
  const { studio, project, store } = context;
  const sandboxes = deps.sandboxes ?? (() => createSandboxProvider(deps.env));
  const now = deps.now ?? (() => new Date());
  const latest = await store.latestPreview(project.projectId);
  if (method === "GET") {
    if (
      latest?.sandboxId === undefined ||
      latest.sandboxId === null ||
      latest.status === "stopped" ||
      latest.status === "failed"
    )
      return json(studio.headers, { preview: latest, logs: [] });
    const env = await envFor(deps, project);
    const state = await livePreviewState(sandboxes(), {
      sandboxId: latest.sandboxId,
      port: latest.port,
      expiresAt: new Date(latest.expiresAt),
      now: now(),
      secrets: Object.values(env),
    });
    const preview =
      state.status === latest.status
        ? latest
        : ((await store.updatePreview(latest.id, { status: state.status })) ?? latest);
    return json(studio.headers, { preview, logs: state.logs });
  }
  if (method === "DELETE") {
    if (latest !== null && latest.sandboxId !== null)
      await stopLivePreview(sandboxes(), latest.sandboxId);
    const preview =
      latest === null ? null : await store.updatePreview(latest.id, { status: "stopped" });
    return json(studio.headers, { preview, logs: [] });
  }
  if (method !== "POST")
    return studioError(404, "not_found", HOSTING_API_COPY.notFound, { headers: studio.headers });
  if (previewKindFor(project) !== "sandbox" || project.templateId === null)
    return studioError(409, "invalid_request", HOSTING_API_COPY.previewNotNeeded, {
      headers: studio.headers,
    });
  if (
    latest !== null &&
    (latest.status === "starting" || latest.status === "running") &&
    new Date(latest.expiresAt) > now()
  )
    return studioError(409, "invalid_request", HOSTING_API_COPY.previewBusy, {
      headers: studio.headers,
    });
  const versionId = project.headVersionId;
  const version = versionId === null ? null : await loadVersion(studio, project, versionId);
  if (version === null)
    return studioError(404, "not_found", HOSTING_API_COPY.notFound, { headers: studio.headers });
  templates ??= loadCodeTemplates();
  const manifest = templates.get(project.templateId);
  if (manifest?.output.kind !== "server")
    return studioError(409, "invalid_request", HOSTING_API_COPY.previewNotNeeded, {
      headers: studio.headers,
    });
  const meter = sandboxMeter(studio.app, studio.session);
  const usage = await meter.usage(studio.session.workspaceId, "guest");
  const reservation = await meter.reserve({
    workspaceId: studio.session.workspaceId,
    subject: studio.session.userId,
    tier: usage.tier,
    ms: SANDBOX_CPU.jobReserveMs,
  });
  if (!reservation.granted)
    return studioError(429, "sandbox_quota", HOSTING_API_COPY.sandboxQuota, {
      headers: studio.headers,
    });
  const kind = sandboxKindFor(deps.env);
  const port = kind === "local" ? await freeLocalPort() : manifest.output.port;
  const files = (await version.files()) ?? [];
  const seed = crypto.randomUUID().replace(/-/g, "").slice(0, 24);
  const env = {
    ...Object.fromEntries(
      manifest.env.vars.map((spec) => [spec.name, previewEnvValue(spec.name, seed)]),
    ),
    ...(await envFor(deps, project)),
  };
  const plan: LivePreviewPlan = {
    files,
    setup: [
      {
        step: "install",
        cmd: SANDBOX_INSTALL_COMMAND.cmd,
        args: [...SANDBOX_INSTALL_COMMAND.args],
        timeoutMs: SETUP_INSTALL_MS,
      },
      { step: "build", ...manifest.commands.build },
    ],
    start:
      manifest.framework === "next"
        ? { cmd: "npx", args: ["next", "start", "--port", String(port), "--hostname", "0.0.0.0"] }
        : { cmd: manifest.output.start.cmd, args: [...manifest.output.start.args] },
    port,
    env,
    allowHosts: allowHosts(env),
  };
  const record = await store.createPreview({
    projectId: project.projectId,
    tier: project.tier,
    versionId: version.versionId,
    sandboxKind: kind,
    port,
    expiresAt: new Date(now().getTime() + HOSTED_PREVIEW_MS),
  });
  const startedAt = Date.now();
  deps.api.schedule(async () => {
    try {
      const started = await startLivePreview(sandboxes(), plan);
      await store.updatePreview(record.id, {
        sandboxId: started.sandboxId,
        url: started.url,
        status: started.status,
        error: started.error,
      });
    } catch (error) {
      await store
        .updatePreview(record.id, {
          status: "failed",
          error:
            error instanceof Error ? error.message.slice(0, 500) : "The preview sandbox failed.",
        })
        .catch(() => undefined);
    } finally {
      await meter
        .settle(
          reservation.reservationId,
          Math.min(cpuMsCharged(Date.now() - startedAt), SANDBOX_CPU.jobReserveMs),
        )
        .catch(() => undefined);
    }
  });
  return json(studio.headers, { preview: record, logs: [] }, 202);
}

export async function autoDeployLatest(
  deps: HostingRuntime,
  app: AppDatabase,
  session: GuestSession,
  tier: HostingTier,
  projectId: string,
): Promise<DeployRecord | null> {
  if (!isStudioEnabled(deps.env, "hosting")) return null;
  const store = deployStore(app, session);
  const target = await store.target(projectId);
  if (target?.autoDeploy !== true) return null;
  const studio: StudioSession = { app, session, via: "cookie", headers: {} };
  const project = await loadProject(studio, tier, projectId);
  const headVersionId = project?.headVersionId ?? null;
  if (project === null || headVersionId === null) return null;
  const version = await loadVersion(studio, project, headVersionId);
  if (version?.approved !== true || version.deployKind === null) return null;
  const result = await deployVersion(deps, { studio, project, store }, version.versionId, "auto");
  return result.ok ? result.deploy : null;
}

const RunProjectSchema = z.object({ projectId: z.uuid() });

export async function autoDeployAfterRun(
  app: AppDatabase,
  session: GuestSession,
  tier: HostingTier,
  input: unknown,
  runtime: HostingRuntime = {
    env: process.env,
    projectEnv: defaultProjectEnv(() => Promise.resolve(app)),
  },
): Promise<void> {
  const parsed = RunProjectSchema.safeParse(input);
  if (!parsed.success) return;
  await autoDeployLatest(runtime, app, session, tier, parsed.data.projectId).catch(
    (error: unknown) => {
      console.error("auto-deploy failed", error instanceof Error ? error.name : "unknown");
    },
  );
  await autoRedeployHosted(runtime, app, session, tier, parsed.data.projectId).catch(
    (error: unknown) => {
      console.error("hosted redeploy failed", error instanceof Error ? error.name : "unknown");
    },
  );
}
