import {
  DeployDetailSchema,
  DeployRecordSchema,
  DomainListSchema,
  HostingSettingsSchema,
  PreviewStateSchema,
  ProjectHostingSchema,
  RuntimeLogsSchema,
  StudioApiErrorSchema,
  type DeployDetail,
  type DeployRecord,
  type DomainList,
  type HostingSettings,
  type HostingTier,
  type LogLine,
  type PreviewState,
  type ProjectHosting,
} from "@delegate/studio";
import { z } from "zod";

export type HostingResult<T> = { ok: true; data: T } | { ok: false; code: string; message: string };

const FALLBACK = "Something went wrong. Try again.";

export async function call<T extends z.ZodType>(
  schema: T,
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<HostingResult<z.infer<T>>> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: init.method ?? "GET",
      cache: "no-store",
      headers: init.body === undefined ? {} : { "Content-Type": "application/json" },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });
  } catch {
    return {
      ok: false,
      code: "network",
      message: "Delegate could not be reached. Check your connection.",
    };
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const parsed = StudioApiErrorSchema.safeParse(body);
    return parsed.success
      ? { ok: false, code: parsed.data.error.code, message: parsed.data.error.message }
      : { ok: false, code: "internal", message: FALLBACK };
  }
  const parsed = schema.safeParse(body);
  return parsed.success
    ? { ok: true, data: parsed.data }
    : { ok: false, code: "internal", message: FALLBACK };
}

const base = (tier: HostingTier, projectId: string) =>
  `/api/studio/hosting/${tier}/${encodeURIComponent(projectId)}`;

const DeployStartSchema = z.object({ deploy: DeployRecordSchema.nullable() });

export const hostingClient = {
  settings: (): Promise<HostingResult<HostingSettings>> =>
    call(HostingSettingsSchema, "/api/settings/hosting"),
  connect: (token: string): Promise<HostingResult<HostingSettings>> =>
    call(HostingSettingsSchema, "/api/settings/hosting", { method: "PUT", body: { token } }),
  disconnect: (): Promise<HostingResult<HostingSettings>> =>
    call(HostingSettingsSchema, "/api/settings/hosting", { method: "DELETE" }),
  state: (tier: HostingTier, projectId: string): Promise<HostingResult<ProjectHosting>> =>
    call(ProjectHostingSchema, base(tier, projectId)),
  setAutoDeploy: (tier: HostingTier, projectId: string, autoDeploy: boolean) =>
    call(ProjectHostingSchema, base(tier, projectId), { method: "PATCH", body: { autoDeploy } }),
  deploy: (tier: HostingTier, projectId: string, versionId?: string) =>
    call(DeployStartSchema, `${base(tier, projectId)}/deploys`, {
      method: "POST",
      body: versionId === undefined ? {} : { versionId },
    }),
  detail: (
    tier: HostingTier,
    projectId: string,
    deployId: string,
  ): Promise<HostingResult<DeployDetail>> =>
    call(DeployDetailSchema, `${base(tier, projectId)}/deploys/${deployId}`),
  runtimeLogs: (
    tier: HostingTier,
    projectId: string,
    deployId: string,
  ): Promise<HostingResult<{ logs: LogLine[] }>> =>
    call(RuntimeLogsSchema, `${base(tier, projectId)}/deploys/${deployId}/runtime-logs`),
  redeploy: (tier: HostingTier, projectId: string, deployId: string) =>
    call(DeployStartSchema, `${base(tier, projectId)}/deploys/${deployId}/redeploy`, {
      method: "POST",
    }),
  rollback: (tier: HostingTier, projectId: string, deployId: string) =>
    call(DeployStartSchema, `${base(tier, projectId)}/deploys/${deployId}/rollback`, {
      method: "POST",
    }),
  domains: (tier: HostingTier, projectId: string): Promise<HostingResult<DomainList>> =>
    call(DomainListSchema, `${base(tier, projectId)}/domains`),
  addDomain: (tier: HostingTier, projectId: string, name: string) =>
    call(DomainListSchema, `${base(tier, projectId)}/domains`, { method: "POST", body: { name } }),
  verifyDomain: (tier: HostingTier, projectId: string, name: string) =>
    call(DomainListSchema, `${base(tier, projectId)}/domains/${encodeURIComponent(name)}/verify`, {
      method: "POST",
    }),
  removeDomain: (tier: HostingTier, projectId: string, name: string) =>
    call(DomainListSchema, `${base(tier, projectId)}/domains/${encodeURIComponent(name)}`, {
      method: "DELETE",
    }),
  preview: (tier: HostingTier, projectId: string): Promise<HostingResult<PreviewState>> =>
    call(PreviewStateSchema, `${base(tier, projectId)}/preview`),
  startPreview: (tier: HostingTier, projectId: string) =>
    call(PreviewStateSchema, `${base(tier, projectId)}/preview`, { method: "POST" }),
  stopPreview: (tier: HostingTier, projectId: string) =>
    call(PreviewStateSchema, `${base(tier, projectId)}/preview`, { method: "DELETE" }),
};

export function isActiveDeploy(deploy: DeployRecord): boolean {
  return deploy.status === "uploading" || deploy.status === "building";
}
