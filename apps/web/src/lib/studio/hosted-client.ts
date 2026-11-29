import {
  DomainListSchema,
  HostedAppStateSchema,
  HostedClaimSchema,
  type DomainList,
  type HostedAppState,
  type HostedClaim,
  type HostingTier,
} from "@delegate/studio";

import { call, type HostingResult } from "./hosting-client";

const base = (tier: HostingTier, projectId: string) =>
  `/api/studio/hosting/${tier}/${encodeURIComponent(projectId)}/host`;

export const hostedClient = {
  state: (
    tier: HostingTier,
    projectId: string,
    logs = false,
  ): Promise<HostingResult<HostedAppState>> =>
    call(HostedAppStateSchema, logs ? `${base(tier, projectId)}?logs=1` : base(tier, projectId)),
  host: (
    tier: HostingTier,
    projectId: string,
    versionId?: string,
  ): Promise<HostingResult<HostedAppState>> =>
    call(HostedAppStateSchema, base(tier, projectId), {
      method: "POST",
      ...(versionId === undefined ? {} : { body: { versionId } }),
    }),
  unhost: (tier: HostingTier, projectId: string): Promise<HostingResult<HostedAppState>> =>
    call(HostedAppStateSchema, base(tier, projectId), { method: "DELETE" }),
  claim: (tier: HostingTier, projectId: string): Promise<HostingResult<HostedClaim>> =>
    call(HostedClaimSchema, `${base(tier, projectId)}/claim`, { method: "POST" }),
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
};

export function isHostedBusy(state: HostedAppState | null): boolean {
  if (state === null) return false;
  return (
    state.app?.status === "deploying" ||
    state.deploys.some((deploy) => deploy.status === "uploading" || deploy.status === "building")
  );
}
