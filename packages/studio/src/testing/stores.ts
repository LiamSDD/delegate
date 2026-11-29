import { type AiGatewayRequest, type AiGatewayResponse, type AiKeyRecord } from "../ai";
import { decodeDatasetTable, type DatasetTable } from "../datasets";
import { STUDIO_LIMITS, STUDIO_RETENTION } from "../limits";
import { QUOTA_BATCH_MAX, quotaWindowStart, type QuotaDecision, type QuotaTake } from "../quota";
import {
  type AiGateway,
  type ContinuationDriver,
  type ContinuationRequest,
  type NewVersion,
  type PublicStudioReader,
  type QuotaStore,
  type StoreResult,
  type StudioStore,
} from "../ports";
import { type Publication } from "../ship";
import { fillCounts } from "../spec";
import { specBytes } from "../catalogue";
import { type Project, type Version, type VersionWithSpec } from "../version";

export interface MemoryStudioOptions {
  workspaceId?: string;
  guest?: boolean;
  githubLogin?: string | null;
  now?: () => Date;
  storageBudgetBytes?: number;
}

export interface MemoryStudio {
  store: StudioStore;
  reader: PublicStudioReader;
  quotas: QuotaStore;
  setGithubLogin(login: string | null): void;
  registerRun(runId: string): void;
  suspend(slug: string, reason: string): void;
  takedown(slug: string, reason: string): boolean;
  restore(slug: string): boolean;
  expireProject(projectId: string): void;
  bytes(): number;
}

const DAY_MS = 86_400_000;

export function createMemoryStudio(options: MemoryStudioOptions = {}): MemoryStudio {
  const workspaceId = options.workspaceId ?? "00000000-0000-4000-8000-000000000001";
  const guest = options.guest ?? true;
  const now = options.now ?? (() => new Date());
  const budget = options.storageBudgetBytes ?? STUDIO_RETENTION.storageBudgetBytes;
  let githubLogin = options.githubLogin ?? null;

  const projects = new Map<string, Project>();
  const versions = new Map<string, VersionWithSpec[]>();
  const blobs = new Map<string, Uint8Array>();
  const publications = new Map<string, Publication>();
  const reports = new Map<string, Set<string>>();
  const keys = new Map<string, AiKeyRecord & { keyHash: string }>();
  const counters = new Map<string, number>();
  const runs = new Set<string>();
  const denied = new Set<string>();
  const published: number[] = [];
  const tier = guest ? STUDIO_RETENTION.guest : STUDIO_RETENTION.connected;

  const refuse = <T>(
    refusal: Extract<StoreResult<T>, { ok: false }>["refusal"],
  ): StoreResult<T> => ({
    ok: false,
    refusal,
  });
  const iso = () => now().toISOString();
  const bytes = () =>
    [...versions.values()].flat().reduce((sum, version) => sum + specBytes(version.spec), 0) +
    [...blobs.values()].reduce((sum, blob) => sum + blob.byteLength, 0);
  const live = (projectId: string): Project | null => {
    const project = projects.get(projectId);
    if (project === undefined) return null;
    return project.expiresAt !== null && Date.parse(project.expiresAt) <= now().getTime()
      ? null
      : project;
  };
  const strip = ({ spec: _spec, ...version }: VersionWithSpec): Version => version;

  const store: StudioStore = {
    createProject(project) {
      const active = [...projects.values()].filter((existing) => existing.status === "active");
      if (active.length >= tier.projects) return Promise.resolve(refuse("project_limit"));
      if (guest && bytes() >= budget * STUDIO_RETENTION.storageRefuseGuestsAt)
        return Promise.resolve(refuse("storage_full"));
      const created: Project = {
        id: project.id,
        workspaceId,
        name: project.name,
        archetype: project.archetype,
        status: "active",
        headVersionId: null,
        activeRunId: null,
        versions: 0,
        createdAt: iso(),
        updatedAt: iso(),
        expiresAt: new Date(now().getTime() + tier.projectDays * DAY_MS).toISOString(),
      };
      projects.set(created.id, created);
      versions.set(created.id, []);
      return Promise.resolve({ ok: true, value: created });
    },
    getProject: (projectId) => Promise.resolve(live(projectId)),
    listProjects: (limit) =>
      Promise.resolve(
        [...projects.values()]
          .filter((project) => live(project.id) !== null)
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
          .slice(0, limit),
      ),
    listProjectCards: (limit) =>
      Promise.resolve(
        [...projects.values()]
          .filter((project) => live(project.id) !== null)
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
          .slice(0, limit)
          .map((project) => {
            const head = versions
              .get(project.id)
              ?.find((entry) => entry.id === project.headVersionId);
            return {
              project,
              head:
                head === undefined
                  ? null
                  : { versionId: head.id, name: head.spec.name, theme: head.spec.theme },
            };
          }),
      ),
    archiveProject(projectId) {
      const project = live(projectId);
      if (project === null) return Promise.resolve(false);
      projects.set(projectId, { ...project, status: "archived", updatedAt: iso() });
      return Promise.resolve(true);
    },
    claimRun(projectId, runId) {
      const project = live(projectId);
      if (project === null) return Promise.resolve(refuse("not_found"));
      if (project.activeRunId !== null && project.activeRunId !== runId)
        return Promise.resolve(refuse("run_active"));
      const claimed = { ...project, activeRunId: runId, updatedAt: iso() };
      projects.set(projectId, claimed);
      return Promise.resolve({ ok: true, value: claimed });
    },
    releaseRun(projectId, runId) {
      const project = projects.get(projectId);
      if (project?.activeRunId === runId)
        projects.set(projectId, { ...project, activeRunId: null, updatedAt: iso() });
      return Promise.resolve();
    },
    commitVersion(version: NewVersion) {
      const project = live(version.projectId);
      const history = versions.get(version.projectId);
      if (project === null || history === undefined) return Promise.resolve(refuse("not_found"));
      const existing = history.find((entry) => entry.id === version.id);
      if (existing !== undefined) return Promise.resolve({ ok: true, value: strip(existing) });
      if (!runs.has(version.runId)) return Promise.resolve(refuse("run_unknown"));
      if (history.length >= tier.versionsPerProject)
        return Promise.resolve(refuse("version_limit"));
      const cap = guest ? STUDIO_LIMITS.guestSpecBytes : STUDIO_LIMITS.specBytes;
      if (specBytes(version.spec) > cap) return Promise.resolve(refuse("spec_too_large"));
      if (guest && bytes() >= budget * STUDIO_RETENTION.storageRefuseGuestsAt)
        return Promise.resolve(refuse("storage_full"));
      const parent = history.find((entry) => entry.id === version.parentVersionId);
      if (version.parentVersionId !== null && parent === undefined)
        return Promise.resolve(refuse("stale_parent"));
      if (
        parent !== undefined &&
        parent.status !== "scaffold" &&
        parent.specHash === version.specHash &&
        parent.kitVersion === version.kitVersion
      )
        return Promise.resolve(refuse("unchanged"));
      const committed: VersionWithSpec = {
        id: version.id,
        projectId: version.projectId,
        number: history.length,
        parentVersionId: version.parentVersionId,
        runId: version.runId,
        label: version.label,
        specHash: version.specHash,
        outputHash: version.outputHash,
        kitVersion: version.kitVersion,
        mode: version.mode,
        status: version.status,
        blocks: fillCounts(version.spec),
        checks: version.checks,
        createdAt: iso(),
        spec: version.spec,
      };
      history.push(committed);
      projects.set(project.id, {
        ...project,
        headVersionId: committed.id,
        versions: history.length,
        name: version.spec.name,
        archetype: version.spec.archetype,
        updatedAt: iso(),
      });
      return Promise.resolve({ ok: true, value: strip(committed) });
    },
    getVersion: (projectId, versionId) =>
      Promise.resolve(
        live(projectId) === null
          ? null
          : (versions.get(projectId)?.find((entry) => entry.id === versionId) ?? null),
      ),
    headVersion(projectId) {
      const project = live(projectId);
      return Promise.resolve(
        project === null
          ? null
          : (versions.get(projectId)?.find((entry) => entry.id === project.headVersionId) ?? null),
      );
    },
    listVersions: (projectId) =>
      Promise.resolve(live(projectId) === null ? [] : (versions.get(projectId) ?? []).map(strip)),
    moveHead(projectId, move) {
      const project = live(projectId);
      if (project?.status !== "active") return Promise.resolve(refuse("not_found"));
      if (project.activeRunId !== null) return Promise.resolve(refuse("run_active"));
      if (project.headVersionId !== move.expectedHeadId)
        return Promise.resolve(refuse("stale_parent"));
      const target = versions.get(projectId)?.find((entry) => entry.id === move.versionId);
      if (target === undefined) return Promise.resolve(refuse("not_found"));
      const moved: Project = {
        ...project,
        headVersionId: target.id,
        name: target.spec.name,
        archetype: target.spec.archetype,
        updatedAt: iso(),
      };
      projects.set(projectId, moved);
      return Promise.resolve({ ok: true, value: moved });
    },
    putBlob(projectId, blob) {
      if (live(projectId) === null) return Promise.resolve(refuse("not_found"));
      if (blob.bytes.byteLength > STUDIO_LIMITS.datasetBytes)
        return Promise.resolve(refuse("spec_too_large"));
      const held = [...blobs.keys()].filter((key) => key.startsWith(`${projectId}/`));
      const known = held.includes(`${projectId}/${blob.sha256}`);
      if (!known && held.length >= STUDIO_LIMITS.blobsPerProject)
        return Promise.resolve(refuse("blob_limit"));
      if (!known && guest && bytes() >= budget * STUDIO_RETENTION.storageRefuseGuestsAt)
        return Promise.resolve(refuse("storage_full"));
      blobs.set(`${projectId}/${blob.sha256}`, blob.bytes);
      return Promise.resolve({ ok: true, value: { sha256: blob.sha256 } });
    },
    getBlob: (projectId, sha256) =>
      Promise.resolve(
        live(projectId) === null ? null : (blobs.get(`${projectId}/${sha256}`) ?? null),
      ),
    publish(input) {
      if (githubLogin === null) return Promise.resolve(refuse("not_authorised"));
      if (denied.has(githubLogin)) return Promise.resolve(refuse("identity_denied"));
      const version = versions.get(input.projectId)?.find((entry) => entry.id === input.versionId);
      if (live(input.projectId) === null || version === undefined)
        return Promise.resolve(refuse("not_found"));
      const sameKit = version.kitVersion === input.kitVersion;
      if (
        version.specHash !== input.specHash ||
        version.status === "scaffold" ||
        (sameKit && version.outputHash !== input.outputHash)
      )
        return Promise.resolve(refuse("stale_parent"));
      const takenDown = [...publications.values()].some(
        (publication) =>
          publication.status === "suspended" &&
          (publication.projectId === input.projectId || publication.specHash === input.specHash),
      );
      if (takenDown) return Promise.resolve(refuse("not_authorised"));
      if ([...publications.values()].some((publication) => publication.runId === input.runId))
        return Promise.resolve(refuse("not_authorised"));
      const dayAgo = now().getTime() - DAY_MS;
      if (published.filter((at) => at > dayAgo).length >= STUDIO_RETENTION.publication.perDay)
        return Promise.resolve(refuse("publication_limit"));
      const liveCount = [...publications.values()].filter(
        (publication) =>
          publication.status === "live" && Date.parse(publication.expiresAt) > now().getTime(),
      ).length;
      if (liveCount >= STUDIO_RETENTION.publication.livePerWorkspace)
        return Promise.resolve(refuse("publication_limit"));
      const latest = now().getTime() + STUDIO_RETENTION.publication.maxDays * DAY_MS;
      const publication: Publication = {
        id: `33333333-3333-4333-8333-${String(publications.size + 1).padStart(12, "0")}`,
        projectId: input.projectId,
        versionId: input.versionId,
        slug: input.slug,
        status: "live",
        specHash: input.specHash,
        outputHash: input.outputHash,
        kitVersion: input.kitVersion,
        runId: input.runId,
        publishedByGithubLogin: githubLogin,
        reports: 0,
        createdAt: iso(),
        expiresAt: new Date(Math.min(input.expiresAt.getTime(), latest)).toISOString(),
        suspendedReason: null,
      };
      publications.set(input.slug, publication);
      published.push(now().getTime());
      return Promise.resolve({ ok: true, value: publication });
    },
    listPublications: (projectId) =>
      Promise.resolve(
        [...publications.values()].filter((publication) => publication.projectId === projectId),
      ),
    revokePublication(publicationId) {
      const publication = [...publications.values()].find((entry) => entry.id === publicationId);
      if (publication === undefined) return Promise.resolve(false);
      publications.set(publication.slug, { ...publication, status: "revoked" });
      return Promise.resolve(true);
    },
    createAiKey(input) {
      if (live(input.projectId) === null) return Promise.resolve(refuse("not_found"));
      const record: AiKeyRecord & { keyHash: string } = {
        id: `00000000-0000-4000-8000-${String(keys.size + 1).padStart(12, "0")}`,
        projectId: input.projectId,
        prefix: input.prefix,
        origins: [...input.origins],
        createdAt: iso(),
        expiresAt: input.expiresAt === null ? null : input.expiresAt.toISOString(),
        revokedAt: null,
        keyHash: input.keyHash,
      };
      keys.set(input.prefix, record);
      const { keyHash: _hash, ...visible } = record;
      return Promise.resolve({ ok: true, value: visible });
    },
    listAiKeys: (projectId) =>
      Promise.resolve(
        [...keys.values()]
          .filter((key) => key.projectId === projectId)
          .map(({ keyHash: _hash, ...visible }) => visible),
      ),
    revokeAiKey(keyId) {
      const key = [...keys.values()].find((entry) => entry.id === keyId);
      if (key === undefined) return Promise.resolve(false);
      keys.set(key.prefix, { ...key, revokedAt: iso() });
      return Promise.resolve(true);
    },
  };

  const reader: PublicStudioReader = {
    resolvePublication(slug) {
      const publication = publications.get(slug);
      if (
        publication?.status !== "live" ||
        Date.parse(publication.expiresAt) <= now().getTime() ||
        live(publication.projectId) === null
      )
        return Promise.resolve(null);
      const version = versions
        .get(publication.projectId)
        ?.find((entry) => entry.id === publication.versionId);
      if (version === undefined) return Promise.resolve(null);
      const datasets = new Map<string, DatasetTable>();
      for (const dataset of version.spec.datasets) {
        const blob = blobs.get(`${publication.projectId}/${dataset.blobSha256}`);
        const table = blob === undefined ? null : decodeDatasetTable(blob);
        if (table !== null) datasets.set(dataset.blobSha256, table);
      }
      return Promise.resolve({ publication, spec: version.spec, datasets, workspaceId, guest });
    },
    reportPublication({ slug, reporterHash }) {
      const publication = publications.get(slug);
      if (publication === undefined) return Promise.resolve({ recorded: false, suspended: false });
      const reporters = reports.get(slug) ?? new Set<string>();
      const recorded =
        !reporters.has(reporterHash) && reporters.size < STUDIO_RETENTION.publication.reportsStored;
      if (recorded) reporters.add(reporterHash);
      reports.set(slug, reporters);
      const suspended =
        publication.status === "live" &&
        reporters.size >= STUDIO_RETENTION.publication.reportsToSuspend;
      publications.set(slug, {
        ...publication,
        reports: reporters.size,
        ...(suspended
          ? { status: "suspended" as const, suspendedReason: "Reported by several visitors" }
          : {}),
      });
      return Promise.resolve({
        recorded,
        suspended: suspended || publication.status === "suspended",
      });
    },
    resolveAiKey(prefix, keyHash) {
      const key = keys.get(prefix);
      if (key?.keyHash !== keyHash || key.revokedAt !== null) return Promise.resolve(null);
      if (key.expiresAt !== null && Date.parse(key.expiresAt) <= now().getTime())
        return Promise.resolve(null);
      const project = live(key.projectId);
      const head = versions
        .get(key.projectId)
        ?.find((entry) => entry.id === project?.headVersionId);
      if (project === null || head === undefined) return Promise.resolve(null);
      return Promise.resolve({
        keyId: key.id,
        projectId: key.projectId,
        workspaceId,
        origins: key.origins,
        guest,
        spec: head.spec,
      });
    },
  };

  const peek = ({ scope, subject, limit, windowSeconds, cost = 1 }: QuotaTake) => {
    const start = quotaWindowStart(now().getTime(), windowSeconds);
    const key = `${scope}\n${subject}\n${String(start)}`;
    const used = counters.get(key) ?? 0;
    const allowed = used + cost <= limit;
    const decide = (taken: boolean): QuotaDecision => ({
      allowed,
      scope,
      used: taken ? used + cost : used,
      limit,
      resetsAt: new Date(start + windowSeconds * 1_000).toISOString(),
    });
    return { key, allowed, next: used + cost, decide };
  };

  const quotas: QuotaStore = {
    take(input) {
      const { key, allowed, next, decide } = peek(input);
      if (allowed) counters.set(key, next);
      return Promise.resolve(decide(allowed));
    },
    takeAll(takes) {
      if (takes.length === 0 || takes.length > QUOTA_BATCH_MAX)
        return Promise.reject(new Error("A quota batch takes between 1 and 8 scopes"));
      const peeked = takes.map(peek);
      const refusedAt = peeked.findIndex((entry) => !entry.allowed);
      if (refusedAt === -1) for (const entry of peeked) counters.set(entry.key, entry.next);
      return Promise.resolve({
        allowed: refusedAt === -1,
        refused: refusedAt === -1 ? null : (peeked[refusedAt]?.decide(false) ?? null),
        decisions: peeked.map((entry) => entry.decide(refusedAt === -1)),
      });
    },
    storageBytes: () => Promise.resolve(bytes()),
  };

  return {
    store,
    reader,
    quotas,
    setGithubLogin(login) {
      githubLogin = login;
    },
    registerRun(runId) {
      runs.add(runId);
    },
    suspend(slug, reason) {
      const publication = publications.get(slug);
      if (publication !== undefined)
        publications.set(slug, { ...publication, status: "suspended", suspendedReason: reason });
    },
    takedown(slug, reason) {
      const target = publications.get(slug);
      if (target === undefined) return false;
      denied.add(target.publishedByGithubLogin);
      for (const publication of publications.values())
        if (
          publication.publishedByGithubLogin === target.publishedByGithubLogin &&
          (publication.status === "live" || publication.status === "suspended")
        )
          publications.set(publication.slug, {
            ...publication,
            status: "suspended",
            suspendedReason: reason,
          });
      return true;
    },
    restore(slug) {
      const publication = publications.get(slug);
      if (publication?.status !== "suspended") return false;
      publications.set(slug, { ...publication, status: "live", suspendedReason: null });
      reports.delete(slug);
      return true;
    },
    expireProject(projectId) {
      const project = projects.get(projectId);
      if (project !== undefined)
        projects.set(projectId, {
          ...project,
          expiresAt: new Date(now().getTime() - 1).toISOString(),
        });
    },
    bytes,
  };
}

export function createRecordingContinuation(): ContinuationDriver & {
  requests: ContinuationRequest[];
} {
  const requests: ContinuationRequest[] = [];
  return {
    name: "recording",
    requests,
    enqueue(request) {
      requests.push(request);
      return Promise.resolve({ accepted: true });
    },
  };
}

export function createScriptedAiGateway(
  respond: (request: AiGatewayRequest) => AiGatewayResponse,
): AiGateway & { requests: AiGatewayRequest[] } {
  const requests: AiGatewayRequest[] = [];
  return {
    requests,
    handle(request) {
      requests.push(request);
      return Promise.resolve(respond(request));
    },
  };
}
