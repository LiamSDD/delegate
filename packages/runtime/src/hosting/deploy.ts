import type {
  DeployRecord,
  DeployStatus,
  DeployTarget,
  DeployTrigger,
  DnsRecord,
  DomainView,
  HostingTier,
} from "@delegate/studio";

import { DEPLOY_LIMITS, fileRefs, type DeployBundle } from "./bundle";
import {
  VercelApiError,
  type BuildEvent,
  type DomainConfig,
  type ProjectDomain,
  type VercelClient,
  type VercelDeployment,
  type VercelReadyState,
} from "./vercel-api";

export interface DeployHistory {
  ensureTarget(projectId: string, tier: HostingTier): Promise<DeployTarget>;
  linkTarget(projectId: string, providerProjectId: string, name: string): Promise<DeployTarget>;
  createDeploy(input: {
    projectId: string;
    versionId: string;
    versionNumber: number;
    trigger: DeployTrigger;
  }): Promise<DeployRecord | null>;
  updateDeploy(
    id: string,
    patch: {
      status?: DeployStatus;
      deploymentId?: string | null;
      url?: string | null;
      error?: string | null;
    },
  ): Promise<DeployRecord | null>;
}

export interface DeployRequest {
  projectId: string;
  tier: HostingTier;
  projectName: string;
  versionId: string;
  versionNumber: number;
  trigger: DeployTrigger;
  bundle: DeployBundle;
  env: Readonly<Record<string, string>>;
}

export interface DeployDeps {
  client: VercelClient;
  history: DeployHistory;
  uploadConcurrency?: number;
}

const UPLOAD_CONCURRENCY = 4;

export class DeployError extends Error {
  override readonly name = "DeployError";
}

export function statusFor(state: VercelReadyState): DeployStatus {
  if (state === "READY") return "ready";
  if (state === "ERROR" || state === "BLOCKED") return "failed";
  if (state === "CANCELED") return "canceled";
  return "building";
}

export function isTerminal(status: DeployStatus): boolean {
  return status === "ready" || status === "failed" || status === "canceled";
}

function httpsUrl(host: string): string {
  return host.startsWith("https://") ? host : `https://${host}`;
}

export function productionUrl(deployment: VercelDeployment): string {
  const alias =
    deployment.alias.find((entry) => entry.endsWith(".vercel.app")) ?? deployment.alias[0];
  return httpsUrl(alias ?? deployment.url);
}

function failureMessage(error: unknown): string {
  if (error instanceof VercelApiError || error instanceof DeployError)
    return error.message.slice(0, 500);
  return "The deploy stopped because of an unexpected error.";
}

async function inBatches<T>(items: readonly T[], size: number, task: (item: T) => Promise<void>) {
  for (let index = 0; index < items.length; index += size)
    await Promise.all(items.slice(index, index + size).map(task));
}

export async function ensureVercelProject(
  deps: DeployDeps,
  input: { projectId: string; tier: HostingTier; projectName: string; framework: string | null },
): Promise<{ id: string; name: string }> {
  const target = await deps.history.ensureTarget(input.projectId, input.tier);
  if (target.providerProjectId !== null && target.providerProjectName !== null) {
    const linked =
      (await deps.client.findProject(target.providerProjectId)) ??
      (await deps.client.findProject(target.providerProjectName));
    if (linked !== null) {
      if (linked.id !== target.providerProjectId)
        await deps.history.linkTarget(input.projectId, linked.id, linked.name);
      return linked;
    }
  }
  const project =
    (await deps.client.findProject(input.projectName)) ??
    (await deps.client.createProject({ name: input.projectName, framework: input.framework }));
  await deps.history.linkTarget(input.projectId, project.id, project.name);
  return project;
}

export async function startDeploy(
  deps: DeployDeps,
  request: DeployRequest,
): Promise<DeployRecord | null> {
  if (Object.keys(request.env).length > DEPLOY_LIMITS.envVars)
    throw new DeployError(
      `A project can set at most ${String(DEPLOY_LIMITS.envVars)} environment variables.`,
    );
  await deps.history.ensureTarget(request.projectId, request.tier);
  const record = await deps.history.createDeploy({
    projectId: request.projectId,
    versionId: request.versionId,
    versionNumber: request.versionNumber,
    trigger: request.trigger,
  });
  if (record === null) return null;
  try {
    const project = await ensureVercelProject(deps, {
      projectId: request.projectId,
      tier: request.tier,
      projectName: request.projectName,
      framework: request.bundle.projectSettings.framework,
    });
    await deps.client.upsertEnv(project.id, request.env);
    await inBatches(request.bundle.files, deps.uploadConcurrency ?? UPLOAD_CONCURRENCY, (file) =>
      deps.client.uploadFile(file.bytes, file.sha1),
    );
    const deployment = await deps.client.createDeployment({
      name: project.name,
      project: project.id,
      files: fileRefs(request.bundle),
      projectSettings: request.bundle.projectSettings,
      meta: {
        delegateProjectId: request.projectId,
        delegateVersionId: request.versionId,
        delegateVersion: String(request.versionNumber),
      },
    });
    return await recordState(deps.history, record.id, deployment);
  } catch (error) {
    return (
      (await deps.history.updateDeploy(record.id, {
        status: "failed",
        error: failureMessage(error),
      })) ?? record
    );
  }
}

async function recordState(
  history: DeployHistory,
  recordId: string,
  deployment: VercelDeployment,
): Promise<DeployRecord | null> {
  const status = statusFor(deployment.readyState);
  return history.updateDeploy(recordId, {
    status,
    deploymentId: deployment.id,
    url: status === "ready" ? productionUrl(deployment) : httpsUrl(deployment.url),
    error:
      status === "failed"
        ? (deployment.errorMessage ?? "The build failed on Vercel; read the build log.").slice(
            0,
            500,
          )
        : null,
  });
}

export async function refreshDeploy(deps: DeployDeps, record: DeployRecord): Promise<DeployRecord> {
  if (isTerminal(record.status) || record.deploymentId === null) return record;
  const deployment = await deps.client.getDeployment(record.deploymentId);
  return (await recordState(deps.history, record.id, deployment)) ?? record;
}

export async function waitForDeploy(
  deps: DeployDeps & { sleep: (ms: number) => Promise<void>; now: () => number },
  record: DeployRecord,
  limits: { pollMs: number; timeoutMs: number },
): Promise<DeployRecord> {
  const deadline = deps.now() + limits.timeoutMs;
  let current = record;
  while (!isTerminal(current.status) && deps.now() < deadline) {
    await deps.sleep(limits.pollMs);
    current = await refreshDeploy(deps, current);
  }
  return current;
}

export async function redeploy(
  deps: DeployDeps,
  input: {
    projectId: string;
    tier: HostingTier;
    providerProjectId: string;
    providerProjectName: string;
    from: DeployRecord;
    env: Readonly<Record<string, string>>;
  },
): Promise<DeployRecord | null> {
  if (input.from.deploymentId === null)
    throw new DeployError("That deploy never reached Vercel, so there is nothing to redeploy.");
  const record = await deps.history.createDeploy({
    projectId: input.projectId,
    versionId: input.from.versionId,
    versionNumber: input.from.versionNumber,
    trigger: "redeploy",
  });
  if (record === null) return null;
  try {
    await deps.client.upsertEnv(input.providerProjectId, input.env);
    const deployment = await deps.client.createDeployment({
      name: input.providerProjectName,
      project: input.providerProjectId,
      deploymentId: input.from.deploymentId,
    });
    return await recordState(deps.history, record.id, deployment);
  } catch (error) {
    return (
      (await deps.history.updateDeploy(record.id, {
        status: "failed",
        error: failureMessage(error),
      })) ?? record
    );
  }
}

export async function rollback(
  deps: DeployDeps,
  input: { projectId: string; providerProjectId: string; to: DeployRecord },
): Promise<DeployRecord | null> {
  if (input.to.deploymentId === null || input.to.status !== "ready")
    throw new DeployError("Only a deploy that went live can be promoted again.");
  await deps.client.promote(input.providerProjectId, input.to.deploymentId);
  const record = await deps.history.createDeploy({
    projectId: input.projectId,
    versionId: input.to.versionId,
    versionNumber: input.to.versionNumber,
    trigger: "rollback",
  });
  if (record === null) return null;
  return deps.history.updateDeploy(record.id, {
    status: "ready",
    deploymentId: input.to.deploymentId,
    url: input.to.url,
  });
}

export function buildLogLines(events: readonly BuildEvent[], maxLines = 400) {
  return events.slice(-maxLines).map((event) => ({
    at: event.at,
    stream:
      event.level === "error"
        ? ("stderr" as const)
        : event.type === "command"
          ? ("info" as const)
          : ("stdout" as const),
    text: event.text.slice(0, 2_000),
  }));
}

function relativeName(name: string, apex: string): string {
  if (name === apex) return "@";
  return name.endsWith(`.${apex}`) ? name.slice(0, -(apex.length + 1)) : name;
}

export function domainView(domain: ProjectDomain, config: DomainConfig | null): DomainView {
  const records: DnsRecord[] = [];
  for (const challenge of domain.verification ?? []) {
    const type = challenge.type.toUpperCase();
    if (type !== "TXT" && type !== "CNAME" && type !== "A") continue;
    records.push({ type, name: challenge.domain, value: challenge.value, purpose: "verify" });
  }
  const apex = domain.name === domain.apexName;
  const ipv4 = [...(config?.recommendedIPv4 ?? [])].sort((a, b) => a.rank - b.rank)[0]?.value[0];
  const cname = [...(config?.recommendedCNAME ?? [])].sort((a, b) => a.rank - b.rank)[0]?.value;
  if (apex && ipv4 !== undefined)
    records.push({
      type: "A",
      name: relativeName(domain.name, domain.apexName),
      value: ipv4,
      purpose: "route",
    });
  if (!apex && cname !== undefined)
    records.push({
      type: "CNAME",
      name: relativeName(domain.name, domain.apexName),
      value: cname.replace(/\.$/, ""),
      purpose: "route",
    });
  const misconfigured = config?.misconfigured ?? true;
  return {
    name: domain.name,
    verified: domain.verified,
    misconfigured,
    status: !domain.verified ? "pending" : misconfigured ? "misconfigured" : "valid",
    records: records.slice(0, 12),
  };
}

export async function describeDomain(
  client: VercelClient,
  providerProjectId: string,
  domain: ProjectDomain,
): Promise<DomainView> {
  const config = await client
    .domainConfig(domain.name, providerProjectId)
    .catch((error: unknown) => {
      if (error instanceof VercelApiError && error.code !== "unauthorized") return null;
      throw error;
    });
  return domainView(domain, config);
}
