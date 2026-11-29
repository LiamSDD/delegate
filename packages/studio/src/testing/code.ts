import {
  CODE_LIMITS,
  CODE_LIMITS_BYOK,
  CodeTemplateManifestSchema,
  SANDBOX_CPU,
  SandboxJobReportSchema,
  type CodeFile,
  type CodeProject,
  type CodeTemplateId,
  type CodeTemplateManifest,
  type CodeVersion,
  type SandboxJobReport,
  type SandboxReservation,
  type SandboxTier,
} from "../code";
import { codeFile, codeSourceHash } from "../node";
import {
  type BuildFile,
  type CodeProjectStore,
  type CodeSandboxJob,
  type CodeSandboxRunner,
  type CodeStoreResult,
  type CodeTemplates,
  type SandboxMeter,
  type StudioCodeMissionDeps,
} from "../ports";

export function sequentialUuids(prefix: string): () => string {
  let next = 0;
  return () => {
    next += 1;
    return `${prefix}${String(next).padStart(12, "0")}`;
  };
}

export const FAKE_LOCKFILE_SHA256 = "a".repeat(64);

const npm = (args: string[], timeoutMs = 120_000) => ({ cmd: "npm" as const, args, timeoutMs });

export const FAKE_CODE_TEMPLATES: readonly CodeTemplateManifest[] = [
  CodeTemplateManifestSchema.parse({
    id: "vite-react",
    version: "0.0.1",
    framework: "vite-react",
    stack: [],
    dependencies: { react: "19.2.0", "react-dom": "19.2.0" },
    devDependencies: { vite: "7.1.0", typescript: "5.9.3", vitest: "3.2.4" },
    lockfileSha256: FAKE_LOCKFILE_SHA256,
    writableRoots: ["src/"],
    commands: {
      typecheck: npm(["run", "typecheck"]),
      build: npm(["run", "build"]),
      test: npm(["test"]),
    },
    output: { kind: "static", dir: "dist/" },
    env: { vars: [] },
    smoke: null,
  }),
  CodeTemplateManifestSchema.parse({
    id: "next-fullstack",
    version: "0.0.1",
    framework: "next",
    stack: ["auth", "database", "api", "payments"],
    dependencies: {
      next: "16.0.0",
      react: "19.2.0",
      "react-dom": "19.2.0",
      "drizzle-orm": "0.44.0",
    },
    devDependencies: { typescript: "5.9.3", vitest: "3.2.4", "@electric-sql/pglite": "0.3.0" },
    lockfileSha256: FAKE_LOCKFILE_SHA256,
    writableRoots: ["app/", "lib/", "drizzle/"],
    commands: {
      typecheck: npm(["run", "typecheck"]),
      build: npm(["run", "build"]),
      test: npm(["test"]),
    },
    output: { kind: "server", port: 3000, start: npm(["run", "start"]) },
    env: {
      vars: [
        {
          name: "DATABASE_URL",
          kind: "url",
          purpose: "Postgres connection string of your own database",
          feature: "database",
          whereToGet: "https://neon.com/docs/connect/connect-from-any-app",
          requiredForDeploy: true,
        },
        {
          name: "STRIPE_SECRET_KEY",
          kind: "secret",
          purpose: "Your own Stripe test-mode secret key",
          feature: "payments",
          whereToGet: "https://docs.stripe.com/keys",
          requiredForDeploy: true,
        },
      ],
    },
    smoke: {
      steps: [
        { kind: "visit", path: "/", expectStatus: 200 },
        { kind: "sign-in", seededUser: "demo" },
        { kind: "checkout", expect: "stub-success" },
      ],
    },
  }),
];

export function createFakeCodeTemplates(
  manifests: readonly CodeTemplateManifest[] = FAKE_CODE_TEMPLATES,
): CodeTemplates {
  const files: Record<string, CodeFile[]> = {
    "vite-react": [codeFile("src/main.tsx", "export {};\n")],
    "next-fullstack": [
      codeFile("app/page.tsx", "export default function Page() { return null; }\n"),
    ],
  };
  return {
    list: () => manifests,
    get: (id: CodeTemplateId) => manifests.find((manifest) => manifest.id === id) ?? null,
    files: (id: CodeTemplateId) => files[id] ?? [],
  };
}

export interface MemoryCodeStoreOptions {
  workspaceId?: string;
  guest?: boolean;
  byok?: boolean;
  now?: () => Date;
}

export interface MemoryCodeStore {
  store: CodeProjectStore;
  registerRun(runId: string): void;
  builds(): number;
}

export function createMemoryCodeStore(options: MemoryCodeStoreOptions = {}): MemoryCodeStore {
  const workspaceId = options.workspaceId ?? "00000000-0000-4000-8000-000000000001";
  const guest = options.guest ?? true;
  const limits = options.byok === true ? CODE_LIMITS_BYOK : CODE_LIMITS;
  const now = options.now ?? (() => new Date());
  const projects = new Map<string, CodeProject>();
  const versions = new Map<string, { version: CodeVersion; files: CodeFile[] }[]>();
  const builds = new Map<string, Map<string, BuildFile>>();
  const runs = new Set<string>();
  const refuse = <T>(
    refusal: Exclude<CodeStoreResult<T>, { ok: true }>["refusal"],
  ): CodeStoreResult<T> => ({
    ok: false,
    refusal,
  });

  const store: CodeProjectStore = {
    createProject(project) {
      const limit = guest ? CODE_LIMITS.guestProjects : CODE_LIMITS.projects;
      if (projects.size >= limit) return Promise.resolve(refuse("project_limit"));
      const created: CodeProject = {
        id: project.id,
        workspaceId,
        name: project.name,
        templateId: project.templateId,
        headVersionId: null,
        activeRunId: null,
        expiresAt: guest ? new Date(now().getTime() + 7 * 86_400_000).toISOString() : null,
        createdAt: now().toISOString(),
      };
      projects.set(project.id, created);
      versions.set(project.id, []);
      return Promise.resolve({ ok: true, value: created });
    },
    getProject(projectId) {
      return Promise.resolve(projects.get(projectId) ?? null);
    },
    listProjects(limit) {
      return Promise.resolve(
        [...projects.values()].slice(0, limit).map((project) => {
          const chain = versions.get(project.id) ?? [];
          const head = chain.find((entry) => entry.version.id === project.headVersionId);
          return {
            id: project.id,
            name: project.name,
            templateId: project.templateId,
            headVersionId: project.headVersionId,
            activeRunId: project.activeRunId,
            versions: chain.length,
            head:
              head === undefined
                ? null
                : {
                    number: head.version.number,
                    status: head.version.status,
                    stubs: head.version.files.filter((file) => file.source === "default").length,
                    built: builds.has(`${project.id}/${head.version.id}`),
                  },
            createdAt: project.createdAt,
            updatedAt: head?.version.createdAt ?? project.createdAt,
            expiresAt: project.expiresAt,
          };
        }),
      );
    },
    listVersions(projectId) {
      return Promise.resolve((versions.get(projectId) ?? []).map((entry) => entry.version));
    },
    claimRun(projectId, runId) {
      const project = projects.get(projectId);
      if (project === undefined) return Promise.resolve(refuse("not_found"));
      if (project.activeRunId !== null && project.activeRunId !== runId)
        return Promise.resolve(refuse("run_active"));
      const claimed = { ...project, activeRunId: runId };
      projects.set(projectId, claimed);
      return Promise.resolve({ ok: true, value: claimed });
    },
    releaseRun(projectId, runId) {
      const project = projects.get(projectId);
      if (project?.activeRunId === runId)
        projects.set(projectId, { ...project, activeRunId: null });
      return Promise.resolve();
    },
    commitVersion(input) {
      const project = projects.get(input.projectId);
      const chain = versions.get(input.projectId);
      if (project === undefined || chain === undefined) return Promise.resolve(refuse("not_found"));
      if (!runs.has(input.runId)) return Promise.resolve(refuse("run_unknown"));
      if (chain.length >= CODE_LIMITS.versionsPerProject)
        return Promise.resolve(refuse("version_limit"));
      if (input.parentVersionId !== project.headVersionId)
        return Promise.resolve(refuse("stale_parent"));
      if (input.files.length > (guest ? limits.guestFiles : limits.files))
        return Promise.resolve(refuse("too_many_files"));
      const bytes = input.files.reduce((sum, file) => sum + file.bytes, 0);
      if (bytes > (guest ? limits.guestSourceBytes : limits.sourceBytes))
        return Promise.resolve(refuse("source_too_large"));
      const sourceHash = codeSourceHash(input.files);
      const parent = chain.at(-1);
      if (
        parent !== undefined &&
        parent.version.status !== "scaffold" &&
        parent.version.sourceHash === sourceHash
      )
        return Promise.resolve(refuse("unchanged"));
      const version: CodeVersion = {
        id: input.id,
        projectId: input.projectId,
        number: chain.length,
        parentVersionId: input.parentVersionId,
        templateId: input.templateId,
        templateVersion: input.templateVersion,
        sourceHash,
        files: input.files.map(({ path, sha256, bytes: size, source }) => ({
          path,
          sha256,
          bytes: size,
          source,
        })),
        status: input.status,
        buildHash: input.buildHash,
        runId: input.runId,
        createdAt: now().toISOString(),
      };
      chain.push({
        version,
        files: input.files.map(({ path, content, sha256, bytes: size }) => ({
          path,
          content,
          sha256,
          bytes: size,
        })),
      });
      projects.set(input.projectId, { ...project, headVersionId: version.id });
      return Promise.resolve({ ok: true, value: version });
    },
    getVersion(projectId, versionId) {
      const found = versions.get(projectId)?.find((entry) => entry.version.id === versionId);
      return Promise.resolve(found ?? null);
    },
    putBuild(input) {
      const found = versions
        .get(input.projectId)
        ?.some((entry) => entry.version.id === input.versionId);
      if (found !== true) return Promise.resolve(refuse("not_found"));
      const bytes = input.files.reduce((sum, file) => sum + file.bytes.byteLength, 0);
      if (input.files.length > CODE_LIMITS.staticBuildFiles || bytes > CODE_LIMITS.staticBuildBytes)
        return Promise.resolve(refuse("build_too_large"));
      for (const key of builds.keys())
        if (key.startsWith(`${input.projectId}/`)) builds.delete(key);
      builds.set(
        `${input.projectId}/${input.versionId}`,
        new Map(input.files.map((file) => [file.path, file])),
      );
      return Promise.resolve({ ok: true, value: { buildHash: input.buildHash } });
    },
    readBuildFile(projectId, versionId, path) {
      return Promise.resolve(builds.get(`${projectId}/${versionId}`)?.get(path) ?? null);
    },
    readBuild(projectId, versionId) {
      const build = builds.get(`${projectId}/${versionId}`);
      return Promise.resolve(build === undefined ? null : [...build.values()]);
    },
  };

  return {
    store,
    registerRun: (runId) => {
      runs.add(runId);
    },
    builds: () => builds.size,
  };
}

const MONTH_MS = 31 * 86_400_000;
const DAY_MS = 86_400_000;

function monthStart(at: Date): Date {
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1));
}

function nextMonth(at: Date): Date {
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1));
}

function nextDay(at: Date): Date {
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate() + 1));
}

export function createMemorySandboxMeter(options: { now?: () => Date } = {}): SandboxMeter & {
  studioUsedMs(): number;
} {
  const now = options.now ?? (() => new Date());
  interface Charge {
    workspaceId: string;
    subject: string;
    tier: SandboxTier;
    ms: number;
    at: number;
  }
  const charges = new Map<string, Charge>();
  const ids = sequentialUuids("33333333-3333-4333-8333-");
  const sum = (filter: (charge: Charge) => boolean) =>
    [...charges.values()].filter(filter).reduce((total, charge) => total + charge.ms, 0);
  const thisMonth = (charge: Charge) =>
    charge.at >= monthStart(now()).getTime() && charge.at > now().getTime() - MONTH_MS;
  const today = (charge: Charge) => charge.at >= nextDay(now()).getTime() - DAY_MS;
  const studioUsed = () => sum(thisMonth);
  const workspaceLimit = (tier: SandboxTier) =>
    tier === "owner"
      ? SANDBOX_CPU.ownerWorkspaceMonthlyMs
      : tier === "connected"
        ? SANDBOX_CPU.connectedWorkspaceMonthlyMs
        : SANDBOX_CPU.guestDailyMs;

  return {
    reserve(input) {
      const refused = (
        refusal: Exclude<SandboxReservation, { granted: true }>["refusal"],
        resetsAt: Date,
      ) =>
        Promise.resolve<SandboxReservation>({
          granted: false,
          refusal,
          resetsAt: resetsAt.toISOString(),
        });
      if (studioUsed() + input.ms > SANDBOX_CPU.studioMonthlyMs)
        return refused("studio_month", nextMonth(now()));
      if (input.tier === "guest") {
        if (studioUsed() >= SANDBOX_CPU.studioMonthlyMs * SANDBOX_CPU.guestsStopAtStudioShare)
          return refused("guests_paused", nextMonth(now()));
        if (
          sum((charge) => today(charge) && charge.tier === "guest") + input.ms >
          SANDBOX_CPU.guestsDailyMs
        )
          return refused("guests_day", nextDay(now()));
        if (
          sum((charge) => today(charge) && charge.subject === input.subject) + input.ms >
          SANDBOX_CPU.guestDailyMs
        )
          return refused("guest_day", nextDay(now()));
      } else if (
        sum((charge) => thisMonth(charge) && charge.workspaceId === input.workspaceId) + input.ms >
        workspaceLimit(input.tier)
      )
        return refused("workspace_month", nextMonth(now()));
      const reservationId = ids();
      charges.set(reservationId, { ...input, at: now().getTime() });
      return Promise.resolve({ granted: true, reservationId, reservedMs: input.ms });
    },
    settle(reservationId, usedMs) {
      const charge = charges.get(reservationId);
      if (charge !== undefined)
        charges.set(reservationId, { ...charge, ms: Math.max(0, Math.ceil(usedMs)) });
      return Promise.resolve();
    },
    usage(workspaceId, tier) {
      const used =
        tier === "guest"
          ? sum((charge) => today(charge) && charge.workspaceId === workspaceId)
          : sum((charge) => thisMonth(charge) && charge.workspaceId === workspaceId);
      return Promise.resolve({
        tier,
        usedMs: used,
        limitMs: workspaceLimit(tier),
        studioUsedMs: studioUsed(),
        studioLimitMs: SANDBOX_CPU.studioMonthlyMs,
        resetsAt: (tier === "guest" ? nextDay(now()) : nextMonth(now())).toISOString(),
      });
    },
    studioUsedMs: studioUsed,
  };
}

export type ScriptedSandboxOutcome =
  | { report: Omit<SandboxJobReport, "jobId" | "round">; build?: BuildFile[] }
  | ((job: CodeSandboxJob) => {
      report: Omit<SandboxJobReport, "jobId" | "round">;
      build?: BuildFile[];
    });

export function createScriptedSandboxRunner(
  outcomes: ScriptedSandboxOutcome[],
): CodeSandboxRunner & {
  jobs: CodeSandboxJob[];
  stopped: string[];
} {
  const jobs: CodeSandboxJob[] = [];
  const stopped: string[] = [];
  return {
    jobs,
    stopped,
    run(job) {
      jobs.push(job);
      const next = outcomes.shift();
      if (next === undefined)
        return Promise.reject(new Error("The scripted sandbox has no outcome left"));
      const outcome = typeof next === "function" ? next(job) : next;
      const report = SandboxJobReportSchema.parse({
        ...outcome.report,
        jobId: job.jobId,
        round: job.round,
      });
      return Promise.resolve({ report, build: outcome.build ?? null });
    },
    stopPreview(jobId) {
      stopped.push(jobId);
      return Promise.resolve();
    },
  };
}

export function createFakeStudioCodeDeps(
  options: MemoryCodeStoreOptions & {
    tier?: SandboxTier;
    outcomes?: ScriptedSandboxOutcome[];
  } = {},
): StudioCodeMissionDeps & {
  memory: MemoryCodeStore;
  runner: ReturnType<typeof createScriptedSandboxRunner>;
  meterState: ReturnType<typeof createMemorySandboxMeter>;
} {
  const memory = createMemoryCodeStore(options);
  const runner = createScriptedSandboxRunner(options.outcomes ?? []);
  const meter = createMemorySandboxMeter(options.now === undefined ? {} : { now: options.now });
  return {
    templates: createFakeCodeTemplates(),
    store: memory.store,
    sandbox: runner,
    meter,
    tier: options.tier ?? (options.guest === false ? "connected" : "guest"),
    workspaceId: options.workspaceId ?? "00000000-0000-4000-8000-000000000001",
    subject: "guest-subject",
    newId: sequentialUuids("44444444-4444-4444-8444-"),
    memory,
    runner,
    meterState: meter,
  };
}
