import { type BuildFile, type Embed } from "@delegate/studio";
import { codeFile, embedOutputHash, sha256Hex } from "@delegate/studio/node";
import {
  createFakeCompiler,
  createFakeStudioDeps,
  createMemoryCodeStore,
  FAKE_KIT_VERSION,
  sampleSpec,
  SAMPLE_PROJECT_ID,
} from "@delegate/studio/testing";
import { describe, expect, it } from "vitest";

import { createEmbedFileCollector } from "./files";

const VERSION_ID = "44444444-4444-4444-8444-444444444444";
const CODE_PROJECT = "77777777-7777-4777-8777-777777777777";
const RUN = "33333333-3333-4333-8333-333333333333";

function embedOf(projectId: string, kind: Embed["kind"] = "static"): Embed {
  return {
    id: "66666666-6666-4666-8666-000000000001",
    projectId,
    workspaceId: "00000000-0000-4000-8000-000000000001",
    kind,
    versionId: kind === "static" ? VERSION_ID : null,
    deploymentUrl: kind === "static" ? null : "https://app.example.com/",
    origins: ["https://shop.example.com"],
    status: kind === "static" ? "pending" : "active",
    outputHash: null,
    createdBy: "visitor",
    createdAt: "2026-11-28T10:00:00.000Z",
    updatedAt: "2026-11-28T10:00:00.000Z",
  };
}

function build(path: string, content: string, mediaType: string): BuildFile {
  const bytes = new TextEncoder().encode(content);
  return { path, mediaType, bytes, sha256: sha256Hex(bytes) };
}

async function kitSources() {
  const studio = createFakeStudioDeps();
  const compiler = createFakeCompiler();
  const spec = sampleSpec(SAMPLE_PROJECT_ID);
  const compiled = compiler.compile(spec, "preview");
  if (!compiled.ok) throw new Error("the sample does not compile");
  await studio.store.createProject({
    id: SAMPLE_PROJECT_ID,
    name: spec.name,
    archetype: "landing",
  });
  studio.memory.registerRun(RUN);
  const committed = await studio.store.commitVersion({
    id: VERSION_ID,
    projectId: SAMPLE_PROJECT_ID,
    parentVersionId: null,
    runId: RUN,
    label: "First version",
    spec,
    specHash: compiled.manifest.specHash,
    outputHash: compiled.manifest.outputHash,
    kitVersion: FAKE_KIT_VERSION,
    mode: "fallback",
    status: "checked",
    checks: null,
  });
  if (!committed.ok) throw new Error(committed.refusal);
  return { studio: studio.store, compiler, manifest: compiled.manifest };
}

async function codeSources(templateId: "vite-react" | "next-app", buildHash?: string) {
  const memory = createMemoryCodeStore();
  memory.registerRun(RUN);
  await memory.store.createProject({ id: CODE_PROJECT, name: "Todos", templateId });
  const files = [
    build(
      "index.html",
      '<!doctype html><script src="./assets/app.js"></script>',
      "text/html; charset=utf-8",
    ),
    build("assets/app.js", "console.log(1)", "text/javascript; charset=utf-8"),
  ];
  const hash = buildHash ?? embedOutputHash(files);
  const committed = await memory.store.commitVersion({
    id: VERSION_ID,
    projectId: CODE_PROJECT,
    parentVersionId: null,
    runId: RUN,
    templateId,
    templateVersion: "1.0.0",
    files: [{ ...codeFile("src/main.tsx", "export {};\n"), source: "model" }],
    status: "verified",
    buildHash: hash,
  });
  if (!committed.ok) throw new Error(committed.refusal);
  await memory.store.putBuild({
    projectId: CODE_PROJECT,
    versionId: VERSION_ID,
    buildHash: hash,
    files,
  });
  return { code: memory.store, files };
}

describe("createEmbedFileCollector", () => {
  it("recompiles a kit version into the exact served files", async () => {
    const { studio, compiler, manifest } = await kitSources();
    const collect = createEmbedFileCollector({ studio, compiler });
    const result = await collect(embedOf(SAMPLE_PROJECT_ID), VERSION_ID);
    if (!result.ok) throw new Error(result.refusal);
    expect(embedOutputHash(result.files)).toBe(manifest.outputHash);
    expect(result.files.map((entry) => entry.path)).toContain("index.html");
    expect(
      await collect(embedOf(SAMPLE_PROJECT_ID), "44444444-4444-4444-8444-000000000000"),
    ).toEqual({ ok: false, refusal: "not_found" });
  });

  it("reads the stored build of a Vite version and checks it against its hash", async () => {
    const { code, files } = await codeSources("vite-react");
    const result = await createEmbedFileCollector({ code })(embedOf(CODE_PROJECT), VERSION_ID);
    expect(result.ok && embedOutputHash(result.files)).toBe(embedOutputHash(files));
    const tampered = await codeSources("vite-react", "c".repeat(64));
    expect(
      await createEmbedFileCollector({ code: tampered.code })(embedOf(CODE_PROJECT), VERSION_ID),
    ).toEqual({ ok: false, refusal: "integrity" });
  });

  it("refuses a server build and a deployment embed as static_only", async () => {
    const { code } = await codeSources("next-app");
    expect(await createEmbedFileCollector({ code })(embedOf(CODE_PROJECT), VERSION_ID)).toEqual({
      ok: false,
      refusal: "static_only",
    });
    expect(
      await createEmbedFileCollector({ code })(embedOf(CODE_PROJECT, "deployment"), VERSION_ID),
    ).toEqual({ ok: false, refusal: "static_only" });
  });
});
