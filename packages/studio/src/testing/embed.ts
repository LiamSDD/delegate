import {
  EMBED_LIMITS,
  EmbedSchema,
  ResolvedEmbedSchema,
  type Embed,
  type EmbedScanResult,
} from "../embed";
import { embedOutputHash, sha256Hex } from "../node";
import {
  type BuildFile,
  type EmbedApprovalDesk,
  type EmbedApprovalRequest,
  type EmbedScanner,
  type EmbedStore,
  type EmbedStoreRefusal,
  type EmbedStoreResult,
  type PublicApprovalDecision,
} from "../ports";
import { publicScanVerdict, type PublicScanFinding } from "../public";
import { sequentialUuids } from "./code";
import { FAKE_SCAN_RULES } from "./public";

export interface MemoryEmbedStoreOptions {
  workspaceId?: string;
  now?: () => Date;
  newId?: () => string;
}

export interface MemoryEmbeds {
  embeds: EmbedStore;
  all(): Embed[];
  snapshot(embedId: string): readonly BuildFile[];
}

function refuse<T>(refusal: EmbedStoreRefusal): EmbedStoreResult<T> {
  return { ok: false, refusal };
}

export function createMemoryEmbedStore(options: MemoryEmbedStoreOptions = {}): MemoryEmbeds {
  const workspaceId = options.workspaceId ?? "00000000-0000-4000-8000-000000000001";
  const now = options.now ?? (() => new Date());
  const newId = options.newId ?? sequentialUuids("66666666-6666-4666-8666-");
  const rows = new Map<string, Embed>();
  const files = new Map<string, readonly BuildFile[]>();
  const live = (embed: Embed) => embed.status !== "revoked";
  const save = (embed: Embed): EmbedStoreResult<Embed> => {
    const parsed = EmbedSchema.parse(embed);
    rows.set(parsed.id, parsed);
    return { ok: true, value: parsed };
  };

  const embeds: EmbedStore = {
    create(input) {
      const all = [...rows.values()].filter(live);
      if (
        all.filter((embed) => embed.projectId === input.projectId).length >=
        EMBED_LIMITS.maxPerProject
      )
        return Promise.resolve(refuse("project_limit"));
      if (all.length >= EMBED_LIMITS.maxPerWorkspace)
        return Promise.resolve(refuse("workspace_limit"));
      const kindMatches =
        input.kind === "static"
          ? input.versionId !== null && input.deploymentUrl === null
          : input.versionId === null && input.deploymentUrl !== null;
      if (!kindMatches) return Promise.resolve(refuse("kind_mismatch"));
      const at = now().toISOString();
      return Promise.resolve(
        save({
          id: newId(),
          projectId: input.projectId,
          workspaceId,
          kind: input.kind,
          versionId: input.versionId,
          deploymentUrl: input.deploymentUrl,
          origins: [...input.origins],
          status: input.kind === "deployment" ? "active" : "pending",
          outputHash: null,
          createdBy: input.createdBy,
          createdAt: at,
          updatedAt: at,
        }),
      );
    },
    get(embedId) {
      return Promise.resolve(rows.get(embedId) ?? null);
    },
    listForProject(projectId) {
      return Promise.resolve([...rows.values()].filter((embed) => embed.projectId === projectId));
    },
    updateOrigins(embedId, origins) {
      const embed = rows.get(embedId);
      if (embed === undefined) return Promise.resolve(refuse("not_found"));
      if (embed.status === "revoked") return Promise.resolve(refuse("revoked"));
      return Promise.resolve(
        save({ ...embed, origins: [...origins], updatedAt: now().toISOString() }),
      );
    },
    setStatus(embedId, status) {
      const embed = rows.get(embedId);
      if (embed === undefined) return Promise.resolve(refuse("not_found"));
      if (embed.status === "revoked") return Promise.resolve(refuse("revoked"));
      if (embed.kind === "deployment" && status !== "revoked")
        return Promise.resolve(refuse("kind_mismatch"));
      if (status === "revoked") files.delete(embedId);
      return Promise.resolve(save({ ...embed, status, updatedAt: now().toISOString() }));
    },
    activate(activation) {
      const embed = rows.get(activation.embedId);
      if (embed === undefined) return Promise.resolve(refuse("not_found"));
      if (embed.status === "revoked") return Promise.resolve(refuse("revoked"));
      if (embed.kind !== "static") return Promise.resolve(refuse("kind_mismatch"));
      const bytes = activation.files.reduce((sum, file) => sum + file.bytes.byteLength, 0);
      if (
        activation.files.length === 0 ||
        activation.files.length > EMBED_LIMITS.maxFiles ||
        bytes > EMBED_LIMITS.maxBytes
      )
        return Promise.resolve(refuse("too_large"));
      const honest = activation.files.every((file) => sha256Hex(file.bytes) === file.sha256);
      if (
        !honest ||
        !activation.files.some((file) => file.path === "index.html") ||
        embedOutputHash(activation.files) !== activation.outputHash
      )
        return Promise.resolve(refuse("hash_mismatch"));
      files.set(activation.embedId, [...activation.files]);
      return Promise.resolve(
        save({
          ...embed,
          versionId: activation.versionId,
          outputHash: activation.outputHash,
          status: "active",
          updatedAt: now().toISOString(),
        }),
      );
    },
    resolvePublic(embedId) {
      const embed = rows.get(embedId);
      if (embed?.status !== "active") return Promise.resolve(null);
      return Promise.resolve(
        ResolvedEmbedSchema.parse({
          embedId: embed.id,
          projectId: embed.projectId,
          kind: embed.kind,
          origins: embed.origins,
          outputHash: embed.outputHash,
          deploymentUrl: embed.deploymentUrl,
        }),
      );
    },
    readPublicFile(embedId, path) {
      const embed = rows.get(embedId);
      if (embed?.status !== "active" || embed.kind !== "static") return Promise.resolve(null);
      return Promise.resolve(files.get(embedId)?.find((file) => file.path === path) ?? null);
    },
  };

  return {
    embeds,
    all: () => [...rows.values()],
    snapshot: (embedId) => files.get(embedId) ?? [],
  };
}

const TEXT_MEDIA = /^(?:text\/|image\/svg\+xml|application\/(?:json|javascript))/;

export function createFakeEmbedScanner(): EmbedScanner {
  const decoder = new TextDecoder();
  return {
    scannerVersion: "0.0.1",
    scan({ files }) {
      const findings: PublicScanFinding[] = [];
      for (const file of files) {
        if (!TEXT_MEDIA.test(file.mediaType)) continue;
        const content = decoder.decode(file.bytes);
        for (const { rule, pattern } of FAKE_SCAN_RULES) {
          const match = pattern.exec(content);
          if (match !== null)
            findings.push({
              rule,
              path: file.path,
              pageId: null,
              blockId: null,
              evidence: match[0].slice(0, 200),
            });
        }
      }
      const result: EmbedScanResult = {
        scannerVersion: "0.0.1",
        outputHash: embedOutputHash(files),
        verdict: publicScanVerdict(findings),
        findings,
      };
      return Promise.resolve(result);
    },
  };
}

export interface MemoryEmbedApprovalDesk extends EmbedApprovalDesk {
  opened: EmbedApprovalRequest[];
  decide(approvalId: string, decision: PublicApprovalDecision): void;
}

export function createMemoryEmbedApprovalDesk(): MemoryEmbedApprovalDesk {
  const opened: EmbedApprovalRequest[] = [];
  const decisions = new Map<string, PublicApprovalDecision>();
  return {
    opened,
    open(request) {
      if (!opened.some((entry) => entry.approvalId === request.approvalId)) opened.push(request);
      return Promise.resolve();
    },
    decision: (approvalId) => Promise.resolve(decisions.get(approvalId) ?? null),
    decide(approvalId, decision) {
      decisions.set(approvalId, decision);
    },
  };
}
