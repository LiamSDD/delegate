import { type AiGatewayRequest, type AiGatewayResponse, type AiKeyRecord } from "./ai";
import { type AppRuntime } from "./app";
import { type AttachmentImageStore } from "./attachments";
import { type KitCatalogue, type SpecIssue } from "./catalogue";
import { type BrowserProbe, type PublishVerdict, type VerificationReport } from "./checks";
import {
  type CodeFile,
  type CodeProject,
  type CodeProjectSummary,
  type CodeTemplateId,
  type CodeTemplateManifest,
  type CodeVersion,
  type CodeVersionStatus,
  type SandboxJobReport,
  type SandboxJobStep,
  type SandboxReservation,
  type SandboxTier,
  type SandboxUsage,
} from "./code";
import { type DatasetTables } from "./datasets";
import {
  type Embed,
  type EmbedApprovalAction,
  type EmbedKind,
  type EmbedScanResult,
  type EmbedStatus,
  type ResolvedEmbed,
} from "./embed";
import { type SmokePlan } from "./fullstack";
import { type PublicLink, type PublicOriginConfig, type PublicScanResult } from "./public";
import { type Archetype } from "./ids";
import { type SpecOp } from "./ops";
import { type PlannedDataTable, type ProjectServicesContext } from "./project-data";
import { type QuotaBatchDecision, type QuotaDecision, type QuotaTake } from "./quota";
import { type Publication, type ReportReason } from "./ship";
import {
  type Block,
  type ContentPack,
  type Dataset,
  type DesignSpec,
  type GenerationMode,
  type ProductBrief,
  type ProjectSpec,
} from "./spec";
import {
  type CheckSummary,
  type PreviewClaims,
  type Project,
  type ProjectFile,
  type ProjectManifest,
  type Version,
  type VersionStatus,
  type VersionWithSpec,
} from "./version";

export class StudioNotImplementedError extends Error {
  override readonly name = "StudioNotImplementedError";
  constructor(part: string) {
    super(`Studio part "${part}" is not implemented yet`);
  }
}

export type CompileTarget = "preview" | "export";

export type CompileResult =
  | { ok: true; files: ProjectFile[]; manifest: ProjectManifest }
  | { ok: false; issues: SpecIssue[] };

export interface CompileAssets {
  datasets: DatasetTables;
}

export interface ProjectCompiler {
  readonly kitVersion: string;
  catalogue(): KitCatalogue;
  appRuntime(): AppRuntime | null;
  compile(spec: ProjectSpec, target: CompileTarget, assets?: CompileAssets): CompileResult;
}

export interface ScaffoldInput {
  projectId: string;
  brief: string;
  archetype?: Archetype;
  content?: ContentPack;
  datasets?: readonly Dataset[];
}

export interface ScaffoldResult {
  brief: ProductBrief;
  ops: SpecOp[];
}

export interface Scaffolder {
  detectArchetype(brief: string): Archetype;
  scaffold(input: ScaffoldInput): ScaffoldResult;
  defaultBlock(input: {
    spec: ProjectSpec;
    brief: ProductBrief;
    type: string;
    blockId: string;
  }): Block | null;
}

export interface CheckInput {
  spec: ProjectSpec;
  files: readonly ProjectFile[];
  manifest: ProjectManifest;
  datasets?: DatasetTables;
  brief?: ProductBrief;
  round: number;
}

export interface SpecChecker {
  readonly checkerVersion: number;
  check(input: CheckInput): VerificationReport;
  withBrowserProbe(report: VerificationReport, probe: BrowserProbe): VerificationReport;
}

export interface PublishGate {
  readonly gateVersion: number;
  evaluate(input: {
    spec: ProjectSpec;
    files: readonly ProjectFile[];
    manifest: ProjectManifest;
    report: VerificationReport;
    modelFlags?: readonly string[];
  }): PublishVerdict;
}

export interface NewProject {
  id: string;
  name: string;
  archetype: Archetype;
}

export interface NewVersion {
  id: string;
  projectId: string;
  parentVersionId: string | null;
  runId: string;
  label: string;
  spec: ProjectSpec;
  specHash: string;
  outputHash: string;
  kitVersion: string;
  mode: GenerationMode;
  status: VersionStatus;
  checks: CheckSummary | null;
}

export type StoreRefusal =
  | "project_limit"
  | "version_limit"
  | "storage_full"
  | "not_found"
  | "stale_parent"
  | "run_active"
  | "spec_too_large"
  | "not_authorised"
  | "publication_limit"
  | "run_unknown"
  | "unchanged"
  | "identity_denied"
  | "blob_limit";

export type StoreResult<T> = { ok: true; value: T } | { ok: false; refusal: StoreRefusal };

export interface ProjectCardSource {
  project: Project;
  head: { versionId: string; name: string; theme: DesignSpec } | null;
}

export interface StudioStore {
  createProject(project: NewProject): Promise<StoreResult<Project>>;
  getProject(projectId: string): Promise<Project | null>;
  listProjects(limit: number): Promise<Project[]>;
  listProjectCards(limit: number): Promise<ProjectCardSource[]>;
  archiveProject(projectId: string): Promise<boolean>;
  claimRun(projectId: string, runId: string): Promise<StoreResult<Project>>;
  releaseRun(projectId: string, runId: string): Promise<void>;
  commitVersion(version: NewVersion): Promise<StoreResult<Version>>;
  getVersion(projectId: string, versionId: string): Promise<VersionWithSpec | null>;
  headVersion(projectId: string): Promise<VersionWithSpec | null>;
  listVersions(projectId: string): Promise<Version[]>;
  moveHead(
    projectId: string,
    move: { versionId: string; expectedHeadId: string },
  ): Promise<StoreResult<Project>>;
  putBlob(
    projectId: string,
    blob: { sha256: string; mediaType: string; bytes: Uint8Array },
  ): Promise<StoreResult<{ sha256: string }>>;
  getBlob(projectId: string, sha256: string): Promise<Uint8Array | null>;
  publish(input: {
    projectId: string;
    versionId: string;
    runId: string;
    specHash: string;
    outputHash: string;
    kitVersion: string;
    slug: string;
    expiresAt: Date;
  }): Promise<StoreResult<Publication>>;
  listPublications(projectId: string): Promise<Publication[]>;
  revokePublication(publicationId: string): Promise<boolean>;
  createAiKey(input: {
    projectId: string;
    prefix: string;
    keyHash: string;
    origins: readonly string[];
    expiresAt: Date | null;
  }): Promise<StoreResult<AiKeyRecord>>;
  listAiKeys(projectId: string): Promise<AiKeyRecord[]>;
  revokeAiKey(keyId: string): Promise<boolean>;
}

export interface ResolvedPublication {
  publication: Publication;
  spec: ProjectSpec;
  datasets: DatasetTables;
  workspaceId: string;
  guest: boolean;
}

export interface ResolvedAiKey {
  keyId: string;
  projectId: string;
  workspaceId: string;
  origins: string[];
  guest: boolean;
  spec: ProjectSpec;
}

export interface PublicStudioReader {
  resolvePublication(slug: string): Promise<ResolvedPublication | null>;
  reportPublication(input: {
    slug: string;
    reporterHash: string;
    reason: ReportReason;
    note?: string;
  }): Promise<{ recorded: boolean; suspended: boolean }>;
  resolveAiKey(prefix: string, keyHash: string): Promise<ResolvedAiKey | null>;
}

export interface QuotaStore {
  take(input: QuotaTake): Promise<QuotaDecision>;
  takeAll(takes: readonly QuotaTake[]): Promise<QuotaBatchDecision>;
  storageBytes(): Promise<number>;
}

export interface PreviewTokens {
  sign(claims: PreviewClaims): string;
  verify(token: string, now: Date): PreviewClaims | null;
}

export interface ContinuationRequest {
  runId: string;
  reason: "yield" | "stalled";
  attempt: number;
  notBefore?: Date;
}

export interface ContinuationDriver {
  readonly name: string;
  enqueue(request: ContinuationRequest): Promise<{ accepted: boolean }>;
}

export interface AiGatewayContext {
  origin: string | null;
  ip: string;
  now: Date;
}

export interface AiGateway {
  handle(request: AiGatewayRequest, context: AiGatewayContext): Promise<AiGatewayResponse>;
}

export interface KnowledgeChunk {
  pageId: string;
  blockId: string;
  title: string;
  text: string;
}

export interface ProjectKnowledge {
  chunks(spec: ProjectSpec): KnowledgeChunk[];
}

export interface ProjectExporter {
  zip(files: readonly ProjectFile[], extra: readonly ProjectFile[]): Uint8Array;
  stackblitz(
    files: readonly ProjectFile[],
    project: { title: string; description: string },
  ): {
    action: string;
    fields: Record<string, string>;
  };
}

export interface StudioMissionDeps {
  compiler: ProjectCompiler;
  scaffolder: Scaffolder;
  checker: SpecChecker;
  gate: PublishGate;
  store: StudioStore;
  quotas: QuotaStore;
  newId(): string;
  connectedGithubLogin?: string;
  attachments?: AttachmentImageStore;
}

export interface CodeTemplates {
  list(): readonly CodeTemplateManifest[];
  get(id: CodeTemplateId): CodeTemplateManifest | null;
  files(id: CodeTemplateId): readonly CodeFile[];
  archive?(id: CodeTemplateId): readonly { path: string; bytes: Uint8Array }[];
}

export interface BuildFile {
  path: string;
  mediaType: string;
  bytes: Uint8Array;
  sha256: string;
}

export type CodeStoreRefusal =
  | "project_limit"
  | "version_limit"
  | "storage_full"
  | "not_found"
  | "stale_parent"
  | "run_active"
  | "run_unknown"
  | "source_too_large"
  | "too_many_files"
  | "build_too_large"
  | "unchanged";

export type CodeStoreResult<T> = { ok: true; value: T } | { ok: false; refusal: CodeStoreRefusal };

export interface NewCodeVersion {
  id: string;
  projectId: string;
  parentVersionId: string | null;
  runId: string;
  templateId: CodeTemplateId;
  templateVersion: string;
  files: readonly (CodeFile & { source: CodeVersion["files"][number]["source"] })[];
  status: CodeVersionStatus;
  buildHash: string | null;
}

export interface CodeProjectStore {
  createProject(project: {
    id: string;
    name: string;
    templateId: CodeTemplateId;
  }): Promise<CodeStoreResult<CodeProject>>;
  getProject(projectId: string): Promise<CodeProject | null>;
  listProjects(limit: number): Promise<CodeProjectSummary[]>;
  listVersions(projectId: string): Promise<CodeVersion[]>;
  claimRun(projectId: string, runId: string): Promise<CodeStoreResult<CodeProject>>;
  releaseRun(projectId: string, runId: string): Promise<void>;
  commitVersion(version: NewCodeVersion): Promise<CodeStoreResult<CodeVersion>>;
  getVersion(
    projectId: string,
    versionId: string,
  ): Promise<{ version: CodeVersion; files: CodeFile[] } | null>;
  putBuild(input: {
    projectId: string;
    versionId: string;
    buildHash: string;
    files: readonly BuildFile[];
  }): Promise<CodeStoreResult<{ buildHash: string }>>;
  readBuildFile(projectId: string, versionId: string, path: string): Promise<BuildFile | null>;
  readBuild(projectId: string, versionId: string): Promise<BuildFile[] | null>;
}

export interface CodeSandboxJob {
  jobId: string;
  workspaceId: string;
  template: CodeTemplateManifest;
  files: readonly CodeFile[];
  steps: readonly SandboxJobStep[];
  round: number;
  reservationId: string;
  reservedMs: number;
  preview: "static" | "server" | "none";
  smoke: SmokePlan | null;
  env?: Readonly<Record<string, string>>;
}

export interface CodeSandboxRunner {
  run(job: CodeSandboxJob): Promise<{ report: SandboxJobReport; build: BuildFile[] | null }>;
  stopPreview(jobId: string): Promise<void>;
}

export interface SandboxMeter {
  reserve(input: {
    workspaceId: string;
    subject: string;
    tier: SandboxTier;
    ms: number;
  }): Promise<SandboxReservation>;
  settle(reservationId: string, usedMs: number): Promise<void>;
  usage(workspaceId: string, tier: SandboxTier): Promise<SandboxUsage>;
}

export interface StudioCodeMissionDeps {
  templates: CodeTemplates;
  store: CodeProjectStore;
  sandbox: CodeSandboxRunner;
  meter: SandboxMeter;
  tier: SandboxTier;
  workspaceId: string;
  subject: string;
  newId(): string;
  connectedGithubLogin?: string;
  sandboxSource?: "own" | "delegate";
  sandboxNotices?: () => readonly string[];
  projectServices?: ProjectServicesPort;
}

export interface ProvisionedTables {
  created: string[];
  existing: string[];
  refused: { name: string; reason: string }[];
}

export interface ProjectServicesPort {
  context(projectId: string): Promise<ProjectServicesContext>;
  provisionTables(
    projectId: string,
    tables: readonly PlannedDataTable[],
  ): Promise<ProvisionedTables>;
  env(projectId: string): Promise<Readonly<Record<string, string>>>;
}

export type PublicLinkRefusal =
  | "origin_unset"
  | "not_kit_version"
  | "scan_failed"
  | "guest_live_limit"
  | "address_live_limit"
  | "global_live_limit"
  | "quota"
  | "suspended_project"
  | "not_found"
  | "not_approved";

export type PublicLinkStoreResult<T> =
  { ok: true; value: T } | { ok: false; refusal: PublicLinkRefusal };

export interface PublicLinkStore {
  publish(input: {
    projectId: string;
    versionId: string;
    runId: string;
    specHash: string;
    outputHash: string;
    kitVersion: string;
    slug: string;
    scan: PublicScanResult;
    guestSubject: string;
    address: string;
  }): Promise<PublicLinkStoreResult<PublicLink>>;
  resolve(
    slug: string,
  ): Promise<{ link: PublicLink; spec: ProjectSpec; datasets: DatasetTables } | null>;
  report(input: {
    slug: string;
    reporterHash: string;
    reason: ReportReason;
    note?: string;
  }): Promise<{ recorded: boolean; suspended: boolean }>;
  remove(linkId: string): Promise<boolean>;
}

export interface PublicPageScanner {
  readonly scannerVersion: string;
  scan(input: {
    spec: ProjectSpec;
    files: readonly ProjectFile[];
    manifest: ProjectManifest;
    verdict: PublishVerdict;
  }): PublicScanResult;
}

export interface PublicApprovalRequest {
  approvalId: string;
  stepId: string;
  projectId: string;
  versionId: string;
  specHash: string;
  outputHash: string;
  kitVersion: string;
  origin: string;
  banner: string;
  hours: number;
  pages: number;
  files: number;
  bytes: number;
}

export interface PublicApprovalDecision {
  decision: "approved" | "rejected";
  decidedBy: { type: "member" | "guest" | "agent" | "system"; id: string };
  reason?: string;
}

export interface PublicApprovalDesk {
  open(request: PublicApprovalRequest): Promise<void>;
  decision(approvalId: string): Promise<PublicApprovalDecision | null>;
}

export interface StudioPublicMissionDeps {
  approvals?: PublicApprovalDesk;
  origin: PublicOriginConfig;
  compiler: ProjectCompiler;
  checker: SpecChecker;
  gate: PublishGate;
  scanner: PublicPageScanner;
  studio: StudioStore;
  links: PublicLinkStore;
  quotas: QuotaStore;
  guestSubject: string;
  address: string;
  newId(): string;
  newSlug(): string;
}

export type EmbedStoreRefusal =
  | "not_found"
  | "project_limit"
  | "workspace_limit"
  | "revoked"
  | "kind_mismatch"
  | "hash_mismatch"
  | "too_large"
  | "not_scanned"
  | "storage_full";

export type EmbedStoreResult<T> =
  { ok: true; value: T } | { ok: false; refusal: EmbedStoreRefusal };

export interface NewEmbed {
  projectId: string;
  kind: EmbedKind;
  versionId: string | null;
  deploymentUrl: string | null;
  origins: readonly string[];
  createdBy: string;
}

export interface EmbedActivation {
  embedId: string;
  versionId: string;
  outputHash: string;
  files: readonly BuildFile[];
  runId: string;
}

export interface EmbedStore {
  create(embed: NewEmbed): Promise<EmbedStoreResult<Embed>>;
  get(embedId: string): Promise<Embed | null>;
  listForProject(projectId: string): Promise<Embed[]>;
  updateOrigins(embedId: string, origins: readonly string[]): Promise<EmbedStoreResult<Embed>>;
  setStatus(
    embedId: string,
    status: Exclude<EmbedStatus, "active">,
  ): Promise<EmbedStoreResult<Embed>>;
  activate(activation: EmbedActivation): Promise<EmbedStoreResult<Embed>>;
  resolvePublic(embedId: string): Promise<ResolvedEmbed | null>;
  readPublicFile(embedId: string, path: string): Promise<BuildFile | null>;
}

export interface EmbedScanner {
  readonly scannerVersion: string;
  scan(input: { files: readonly BuildFile[] }): Promise<EmbedScanResult>;
}

export type EmbedFilesRefusal = "static_only" | "not_found" | "not_built" | "integrity";

export type EmbedFilesResult =
  { ok: true; files: BuildFile[] } | { ok: false; refusal: EmbedFilesRefusal };

export interface EmbedApprovalRequest extends EmbedApprovalAction {
  stepId: string;
  publicOrigin: string;
  paths: readonly string[];
}

export interface EmbedApprovalDesk {
  open(request: EmbedApprovalRequest): Promise<void>;
  decision(approvalId: string): Promise<PublicApprovalDecision | null>;
}

export interface StudioEmbedMissionDeps {
  origin: PublicOriginConfig;
  embeds: EmbedStore;
  scanner: EmbedScanner;
  files(embed: Embed, versionId: string): Promise<EmbedFilesResult>;
  approvals?: EmbedApprovalDesk;
}
