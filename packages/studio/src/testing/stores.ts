import { type AiGatewayRequest, type AiGatewayResponse, type AiKeyRecord } from "../ai";
import { STUDIO_LIMITS, STUDIO_RETENTION } from "../limits";
import { quotaWindowStart, type QuotaDecision } from "../quota";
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
  suspend(slug: string, reason: string): void;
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
      if (history.length >= tier.versionsPerProject)
        return Promise.resolve(refuse("version_limit"));
      if (specBytes(version.spec) > STUDIO_LIMITS.specBytes)
        return Promise.resolve(refuse("spec_too_large"));
      if (
        version.parentVersionId !== null &&
        !history.some((entry) => entry.id === version.parentVersionId)
      )
        return Promise.resolve(refuse("stale_parent"));
      const committed: VersionWithSpec = {
        id: version.id,
        projectId: version.projectId,
        number: history.length,
        parentVersionId: version.parentVersionId,
        runId: version.runId,
        label: version.label,
        specHash: version.specHash,
        outputHash: version.outputHash,
        kitVersion: version.spec.kitVersion,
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
    putBlob(projectId, blob) {
      if (live(projectId) === null) return Promise.resolve(refuse("not_found"));
      if (blob.bytes.byteLength > STUDIO_LIMITS.datasetBytes)
        return Promise.resolve(refuse("spec_too_large"));
      blobs.set(`${projectId}/${blob.sha256}`, blob.bytes);
      return Promise.resolve({ ok: true, value: { sha256: blob.sha256 } });
    },
    getBlob: (projectId, sha256) =>
      Promise.resolve(
        live(projectId) === null ? null : (blobs.get(`${projectId}/${sha256}`) ?? null),
      ),
    publish(input) {
      if (githubLogin === null) return Promise.resolve(refuse("not_authorised"));
      const version = versions.get(input.projectId)?.find((entry) => entry.id === input.versionId);
      if (live(input.projectId) === null || version === undefined)
        return Promise.resolve(refuse("not_found"));
      if (version.specHash !== input.specHash || version.outputHash !== input.outputHash)
        return Promise.resolve(refuse("stale_parent"));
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
        runId: input.runId,
        publishedByGithubLogin: githubLogin,
        reports: 0,
        createdAt: iso(),
        expiresAt: new Date(Math.min(input.expiresAt.getTime(), latest)).toISOString(),
        suspendedReason: null,
      };
      publications.set(input.slug, publication);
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
      return Promise.resolve(
        version === undefined ? null : { publication, spec: version.spec, workspaceId, guest },
      );
    },
    reportPublication({ slug, reporterHash }) {
      const publication = publications.get(slug);
      if (publication === undefined) return Promise.resolve({ recorded: false, suspended: false });
      const reporters = reports.get(slug) ?? new Set<string>();
      const recorded = !reporters.has(reporterHash);
      reporters.add(reporterHash);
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

  const quotas: QuotaStore = {
    take({ scope, subject, limit, windowSeconds, cost = 1 }) {
      const start = quotaWindowStart(now().getTime(), windowSeconds);
      const key = `${scope}\n${subject}\n${String(start)}`;
      const used = counters.get(key) ?? 0;
      const allowed = used + cost <= limit;
      if (allowed) counters.set(key, used + cost);
      const decision: QuotaDecision = {
        allowed,
        scope,
        used: allowed ? used + cost : used,
        limit,
        resetsAt: new Date(start + windowSeconds * 1_000).toISOString(),
      };
      return Promise.resolve(decision);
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
    suspend(slug, reason) {
      const publication = publications.get(slug);
      if (publication !== undefined)
        publications.set(slug, { ...publication, status: "suspended", suspendedReason: reason });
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
