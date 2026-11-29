import {
  STUDIO_COPY,
  type ProjectList,
  type ProjectView,
  type RunRequest,
  type Version,
  type VersionView,
} from "@delegate/studio";

import {
  checksLabel,
  expiryLabel,
  versionBadges,
  type ChecksLabel,
  type ExpiryLabel,
  type VersionBadge,
  type VersionOrigin,
} from "./labels";
import { WORKBENCH_COPY } from "./notices";

export interface VersionAllowance {
  used: number;
  limit: number;
  left: number;
  atCap: boolean;
}

export function versionAllowance(
  view: Pick<ProjectView, "project" | "versionLimit">,
): VersionAllowance {
  const used = view.project.versions;
  const left = Math.max(0, view.versionLimit - used);
  return { used, limit: view.versionLimit, left, atCap: left === 0 };
}

export type ChangeBlock = "run_active" | "version_cap" | "expired" | "archived";

export interface ChangeGate {
  allowed: boolean;
  block: ChangeBlock | null;
  reason: string | null;
}

export function changeGate(view: ProjectView, now: number): ChangeGate {
  const expiry = expiryLabel(view.project.expiresAt, now);
  if (view.project.status === "archived" || expiry?.expired === true)
    return { allowed: false, block: "expired", reason: WORKBENCH_COPY.expired };
  if (view.activeRun !== null)
    return { allowed: false, block: "run_active", reason: WORKBENCH_COPY.runActive };
  if (versionAllowance(view).atCap)
    return { allowed: false, block: "version_cap", reason: STUDIO_COPY.versionLimit };
  return { allowed: true, block: null, reason: null };
}

export interface ThreadEntry {
  version: Version;
  isHead: boolean;
  isRestore: boolean;
  parentNumber: number | null;
  request: RunRequest | null;
  firstOfRun: boolean;
  restoredFrom: number | null;
  badges: VersionBadge[];
  checks: ChecksLabel | null;
  runHref: string;
  traceHref: string;
}

export function requestMap(view: Pick<ProjectView, "requests">): ReadonlyMap<string, RunRequest> {
  return new Map((view.requests ?? []).map((request) => [request.runId, request]));
}

export function versionOrigin(
  version: Pick<Version, "runId">,
  view: Pick<ProjectView, "versions" | "requests">,
): VersionOrigin {
  const request = requestMap(view).get(version.runId);
  if (request?.kind === "restore") {
    const from = view.versions.find((candidate) => candidate.id === request.fromVersionId);
    return { kind: "restore", from: from ?? null };
  }
  return request?.kind === "edit" ? { kind: "edit" } : { kind: "build" };
}

export function threadEntries(
  view: Pick<ProjectView, "versions" | "head" | "requests">,
): ThreadEntry[] {
  const byId = new Map(view.versions.map((version) => [version.id, version]));
  const requests = requestMap(view);
  const seen = new Set<string>();
  return [...view.versions]
    .sort((a, b) => a.number - b.number)
    .map((version) => {
      const parent =
        version.parentVersionId === null ? undefined : byId.get(version.parentVersionId);
      const request = requests.get(version.runId) ?? null;
      const firstOfRun = !seen.has(version.runId);
      seen.add(version.runId);
      const restored =
        request?.kind === "restore" && request.fromVersionId !== undefined
          ? byId.get(request.fromVersionId)
          : undefined;
      return {
        version,
        isHead: view.head?.id === version.id,
        isRestore: request === null ? /^restor/i.test(version.label) : request.kind === "restore",
        parentNumber: parent?.number ?? null,
        request,
        firstOfRun,
        restoredFrom: restored?.number ?? null,
        badges: versionBadges(version, versionOrigin(version, view)),
        checks: checksLabel(version.checks),
        runHref: `/runs/${version.runId}`,
        traceHref: `/runs/${version.runId}/trace`,
      };
    });
}

export function requestText(request: RunRequest | null | undefined): string | null {
  if (request === null || request === undefined) return null;
  return request.kind === "create" || request.kind === "change" ? (request.text ?? null) : null;
}

export interface HeadMoves {
  undo: Version | null;
  redo: Version | null;
}

export function headMoves(view: Pick<ProjectView, "versions" | "head">): HeadMoves {
  const head = view.head;
  if (head === null) return { undo: null, redo: null };
  const undo =
    head.parentVersionId === null
      ? null
      : (view.versions.find((version) => version.id === head.parentVersionId) ?? null);
  const redo =
    [...view.versions]
      .filter((version) => version.parentVersionId === head.id && version.number > head.number)
      .sort((a, b) => b.number - a.number)[0] ?? null;
  return { undo, redo };
}

export type ListState =
  | { kind: "ready" }
  | { kind: "empty" }
  | { kind: "at_limit"; used: number; limit: number }
  | { kind: "storage_full" };

export function listState(list: ProjectList): { create: ListState; empty: boolean } {
  const empty = list.projects.length === 0;
  if (list.allowance.storageFull && list.allowance.tier !== "member")
    return { create: { kind: "storage_full" }, empty };
  if (list.allowance.projects.used >= list.allowance.projects.limit)
    return {
      create: {
        kind: "at_limit",
        used: list.allowance.projects.used,
        limit: list.allowance.projects.limit,
      },
      empty,
    };
  return { create: empty ? { kind: "empty" } : { kind: "ready" }, empty };
}

export interface HonestState {
  key: VersionBadge["key"] | "kit_updated" | "out_of_scope" | "storage_full" | "expired";
  tone: "neutral" | "warning" | "danger";
  title: string;
  body: string;
  items?: { text: string; alternative: string }[];
}

export function honestStates(
  view: ProjectView,
  selected: VersionView | null,
  now: number,
): HonestState[] {
  const states: HonestState[] = [];
  const expiry: ExpiryLabel | null = expiryLabel(view.project.expiresAt, now);
  if (expiry?.expired === true || view.project.status === "archived")
    states.push({
      key: "expired",
      tone: "danger",
      title: "Project expired",
      body: WORKBENCH_COPY.expired,
    });
  if (view.allowance.storageFull)
    states.push({
      key: "storage_full",
      tone: "warning",
      title: "Storage is full",
      body: STUDIO_COPY.storageFull,
    });
  if (selected === null) return states;
  const { version, spec } = selected;
  for (const badge of versionBadges(version, versionOrigin(version, view)))
    if (badge.body !== null)
      states.push({
        key: badge.key,
        tone: badge.key === "scaffold" ? "neutral" : "warning",
        title: badge.label,
        body: badge.body,
      });
  if (selected.manifest.kitVersion !== version.kitVersion)
    states.push({
      key: "kit_updated",
      tone: "neutral",
      title: "Kit updated",
      body: STUDIO_COPY.kitUpdated,
    });
  if (spec.unsupported.length > 0)
    states.push({
      key: "out_of_scope",
      tone: "neutral",
      title: "Not built, and what was built instead",
      body: STUDIO_COPY.outOfScope,
      items: spec.unsupported.map((entry) => ({
        text: entry.text,
        alternative: entry.alternative,
      })),
    });
  return states;
}

export function selectedVersionId(view: ProjectView, requested: string | null): string | null {
  if (requested !== null && view.versions.some((version) => version.id === requested))
    return requested;
  return view.head?.id ?? view.versions.at(-1)?.id ?? null;
}
