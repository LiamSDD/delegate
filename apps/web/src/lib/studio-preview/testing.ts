import {
  applyOps,
  encodeDatasetTable,
  type CompileResult,
  type DatasetTable,
  type PreviewClaims,
  type ProjectCompiler,
  type ProjectFile,
  type ProjectSpec,
  type PublishGate,
  type QuotaStore,
} from "@delegate/studio";
import { createPreviewTokens, outputHash, sha256Hex, specHash } from "@delegate/studio/node";
import {
  createFakeChecker,
  createFakeCompiler,
  createFakePublishGate,
  createMemoryStudio,
  FAKE_CATALOGUE,
  sampleSpec,
  type MemoryStudio,
} from "@delegate/studio/testing";

export const FIXTURE_SECRET = ["preview", "fixture", "key", "material", "for", "tests"].join("-");
export const FIXTURE_WORKSPACE = "00000000-0000-4000-8000-00000000000a";
export const FIXTURE_OTHER_WORKSPACE = "00000000-0000-4000-8000-00000000000b";
export const FIXTURE_USER = "00000000-0000-4000-8000-0000000000a1";
export const FIXTURE_PROJECT = "11111111-1111-4111-8111-111111111111";
export const FIXTURE_OTHER_PROJECT = "11111111-1111-4111-8111-222222222222";
export const FIXTURE_FOREIGN_PROJECT = "11111111-1111-4111-8111-333333333333";
export const FIXTURE_NOW = new Date("2026-11-26T12:00:00.000Z");

export type CompilerFactory = () => ProjectCompiler;

export interface ContentFixture {
  parts: {
    store: (
      app: unknown,
      session: { userId: string; workspaceId: string },
    ) => MemoryStudio["store"];
    reader: (app: unknown) => MemoryStudio["reader"];
    quotas: (app: unknown) => QuotaStore;
    compiler: () => ProjectCompiler;
    checker: (compiler: ProjectCompiler) => ReturnType<typeof createFakeChecker>;
    gate: () => PublishGate;
    now: () => Date;
  };
  studios: Map<string, MemoryStudio>;
  clock: { now: Date; advance(ms: number): void };
  setCompiler(compiler: ProjectCompiler): void;
  setGate(gate: PublishGate): void;
  token(claims?: Partial<PreviewClaims>, secret?: string): string;
  versionId(projectId: string, index?: number): string;
  addProject(input: {
    workspaceId?: string;
    projectId: string;
    spec?: ProjectSpec;
    tables?: readonly { id: string; table: DatasetTable; store?: boolean }[];
  }): Promise<{ versionId: string; spec: ProjectSpec; outputHash: string; kitVersion: string }>;
  publish(input: {
    projectId: string;
    versionId: string;
    slug: string;
    workspaceId?: string;
    expiresInMs?: number;
  }): Promise<void>;
}

let runCounter = 0;

function nextRunId(): string {
  runCounter += 1;
  return `44444444-4444-4444-8444-${String(runCounter).padStart(12, "0")}`;
}

export function datasetSpec(
  spec: ProjectSpec,
  tables: readonly { id: string; table: DatasetTable }[],
): ProjectSpec {
  const ops = tables.map(({ id, table }) => {
    const bytes = encodeDatasetTable(table);
    return {
      op: "set_dataset" as const,
      dataset: {
        id,
        name: `Dataset ${id}`,
        blobSha256: sha256Hex(bytes),
        bytes: bytes.byteLength,
        rows: table.rows.length,
        columns: table.columns,
      },
    };
  });
  const applied = applyOps(spec, ops);
  if (!applied.ok) throw new Error(applied.issues[0]?.message ?? "dataset ops failed");
  return applied.spec;
}

export const SAMPLE_TABLE: DatasetTable = {
  v: 1,
  columns: [
    { id: "month", label: "Month", type: "text" },
    { id: "walks", label: "Walks", type: "number" },
  ],
  rows: [
    ["Jan", 41],
    ["Feb", 52],
    ["Mar", 67],
  ],
};

export function createContentFixture(): ContentFixture {
  const clock = {
    now: new Date(FIXTURE_NOW),
    advance(ms: number) {
      clock.now = new Date(clock.now.getTime() + ms);
    },
  };
  const now = () => clock.now;
  const studios = new Map<string, MemoryStudio>();
  const studio = (workspaceId: string): MemoryStudio => {
    let found = studios.get(workspaceId);
    if (found === undefined) {
      found = createMemoryStudio({ workspaceId, guest: false, githubLogin: "octo-author", now });
      studios.set(workspaceId, found);
    }
    return found;
  };
  const tokens = createPreviewTokens(FIXTURE_SECRET);
  let compiler: ProjectCompiler = createFakeCompiler();
  let gate: PublishGate = createFakePublishGate();
  const versions = new Map<string, string[]>();

  const fixture: ContentFixture = {
    parts: {
      store: (_app, session) => studio(session.workspaceId).store,
      reader: () => {
        const readers = [...studios.values()].map((entry) => entry.reader);
        return {
          async resolvePublication(slug) {
            for (const reader of readers) {
              const found = await reader.resolvePublication(slug);
              if (found !== null) return found;
            }
            return null;
          },
          reportPublication: (input) =>
            (readers[0] ?? studio(FIXTURE_WORKSPACE).reader).reportPublication(input),
          resolveAiKey: () => Promise.resolve(null),
        };
      },
      quotas: () => studio(FIXTURE_WORKSPACE).quotas,
      compiler: () => compiler,
      checker: (current) => createFakeChecker(current.catalogue()),
      gate: () => gate,
      now,
    },
    studios,
    clock,
    setCompiler(next) {
      compiler = next;
    },
    setGate(next) {
      gate = next;
    },
    token(claims = {}, secret = FIXTURE_SECRET) {
      const signer = secret === FIXTURE_SECRET ? tokens : createPreviewTokens(secret);
      return signer.sign({
        v: 1,
        projectId: FIXTURE_PROJECT,
        versionId: fixture.versionId(claims.projectId ?? FIXTURE_PROJECT),
        workspaceId: FIXTURE_WORKSPACE,
        userId: FIXTURE_USER,
        expiresAt: Math.floor(clock.now.getTime() / 1_000) + 900,
        ...claims,
      });
    },
    versionId(projectId, index = 0) {
      return versions.get(projectId)?.[index] ?? "55555555-5555-4555-8555-000000000000";
    },
    async addProject({ workspaceId = FIXTURE_WORKSPACE, projectId, spec, tables = [] }) {
      const memory = studio(workspaceId);
      const base = spec ?? sampleSpec(projectId);
      const withData = tables.length === 0 ? base : datasetSpec(base, tables);
      const created = await memory.store.createProject({
        id: projectId,
        name: withData.name,
        archetype: withData.archetype,
      });
      if (!created.ok) throw new Error(`createProject refused: ${created.refusal}`);
      for (const { table, store } of tables)
        if (store !== false) {
          const bytes = encodeDatasetTable(table);
          const put = await memory.store.putBlob(projectId, {
            sha256: sha256Hex(bytes),
            mediaType: "application/vnd.delegate.dataset+json",
            bytes,
          });
          if (!put.ok) throw new Error(`putBlob refused: ${put.refusal}`);
        }
      const datasets = new Map(
        tables.map(({ table }) => [sha256Hex(encodeDatasetTable(table)), table] as const),
      );
      const compiled = compiler.compile(withData, "preview", { datasets });
      if (!compiled.ok) throw new Error(compiled.issues[0]?.message ?? "compile failed");
      const runId = nextRunId();
      memory.registerRun(runId);
      const id = `55555555-5555-4555-8555-${String(runCounter).padStart(12, "0")}`;
      const committed = await memory.store.commitVersion({
        id,
        projectId,
        parentVersionId: null,
        runId,
        label: "Version 1",
        spec: withData,
        specHash: specHash(withData),
        outputHash: compiled.manifest.outputHash,
        kitVersion: compiler.kitVersion,
        mode: "model",
        status: "checked",
        checks: null,
      });
      if (!committed.ok) throw new Error(`commitVersion refused: ${committed.refusal}`);
      versions.set(projectId, [...(versions.get(projectId) ?? []), id]);
      return {
        versionId: id,
        spec: withData,
        outputHash: compiled.manifest.outputHash,
        kitVersion: compiler.kitVersion,
      };
    },
    async publish({ projectId, versionId, slug, workspaceId = FIXTURE_WORKSPACE, expiresInMs }) {
      const memory = studio(workspaceId);
      const version = await memory.store.getVersion(projectId, versionId);
      if (version === null) throw new Error("no such version");
      const runId = nextRunId();
      memory.registerRun(runId);
      const published = await memory.store.publish({
        projectId,
        versionId,
        runId,
        specHash: version.specHash,
        outputHash: version.outputHash,
        kitVersion: version.kitVersion,
        slug,
        expiresAt: new Date(clock.now.getTime() + (expiresInMs ?? 7 * 86_400_000)),
      });
      if (!published.ok) throw new Error(`publish refused: ${published.refusal}`);
    },
  };
  return fixture;
}

function textFile(path: string, mediaType: ProjectFile["mediaType"], content: string): ProjectFile {
  return {
    path,
    mediaType,
    encoding: "utf8",
    content,
    sha256: sha256Hex(content),
    bytes: new TextEncoder().encode(content).byteLength,
  };
}

export function compilerWithKit(
  kitVersion: string,
  options: { extraScript?: boolean; cssSuffix?: string; bytesOfKit?: string } = {},
): ProjectCompiler {
  const base = createFakeCompiler(FAKE_CATALOGUE, {
    kitVersion: options.bytesOfKit ?? kitVersion,
  });
  return {
    kitVersion,
    catalogue: () => base.catalogue(),
    appRuntime: () => base.appRuntime(),
    compile(spec, target, assets): CompileResult {
      const result = base.compile(spec, target, assets);
      if (!result.ok) return result;
      const files = result.files.map((file) =>
        options.cssSuffix !== undefined && file.path === "assets/kit.css"
          ? textFile(file.path, file.mediaType, `${file.content}${options.cssSuffix}`)
          : file,
      );
      if (options.extraScript === true)
        files.push(textFile("assets/extra.js", "text/javascript; charset=utf-8", "void 0;\n"));
      const entries = files.map(({ path, mediaType, sha256, bytes }) => ({
        path,
        mediaType,
        sha256,
        bytes,
      }));
      return {
        ok: true,
        files,
        manifest: {
          ...result.manifest,
          kitVersion,
          files: entries,
          outputHash: outputHash(entries),
          executable: entries
            .filter((entry) => entry.mediaType === "text/javascript; charset=utf-8")
            .map(({ path, sha256 }) => ({ path, sha256 })),
          totalBytes: entries.reduce((sum, entry) => sum + entry.bytes, 0),
        },
      };
    },
  };
}

export function refusingGate(): PublishGate {
  const gate = createFakePublishGate();
  return {
    gateVersion: gate.gateVersion,
    evaluate(input) {
      const verdict = gate.evaluate(input);
      return {
        ...verdict,
        allowed: false,
        findings: [
          ...verdict.findings,
          {
            rule: "credential-field",
            severity: "block",
            detail: "The new rendering asks for a password",
            source: "code",
          },
        ],
      };
    },
  };
}

export function hostileCompiler(pages: {
  index: string;
  script: string | null;
  extra?: Record<string, string>;
}): ProjectCompiler {
  const base = createFakeCompiler();
  return {
    kitVersion: base.kitVersion,
    catalogue: () => base.catalogue(),
    appRuntime: () => base.appRuntime(),
    compile(spec, target): CompileResult {
      const files: ProjectFile[] = [
        textFile("index.html", "text/html; charset=utf-8", pages.index),
        textFile("assets/kit.css", "text/css; charset=utf-8", "body{font:16px system-ui}\n"),
        ...(pages.script === null
          ? []
          : [textFile("assets/kit.js", "text/javascript; charset=utf-8", pages.script)]),
        ...Object.entries(pages.extra ?? {}).map(([path, content]) =>
          textFile(path, "text/html; charset=utf-8", content),
        ),
      ];
      const entries = files.map(({ path, mediaType, sha256, bytes }) => ({
        path,
        mediaType,
        sha256,
        bytes,
      }));
      return {
        ok: true,
        files,
        manifest: {
          projectId: spec.projectId,
          kitVersion: base.kitVersion,
          specHash: specHash(spec),
          outputHash: outputHash(entries),
          exportHash: null,
          target,
          files: entries,
          pages: [{ pageId: "home", path: "/", file: "index.html", title: "Home" }],
          executable: entries
            .filter((entry) => entry.mediaType === "text/javascript; charset=utf-8")
            .map(({ path, sha256 }) => ({ path, sha256 })),
          totalBytes: entries.reduce((sum, entry) => sum + entry.bytes, 0),
        },
      };
    },
  };
}
