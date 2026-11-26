import { type ProjectCompiler } from "@delegate/studio";
import { sha256Hex } from "@delegate/studio/node";
import {
  createFakeChecker,
  createFakeCompiler,
  createFakePublishGate,
  createFakeStudioDeps,
  FAKE_KIT_VERSION,
  sampleSpec,
} from "@delegate/studio/testing";
import { describe, expect, it } from "vitest";

import { resolveSharedPage, type SharedPageParts } from "./hosted";

const PROJECT = "11111111-1111-4111-8111-111111111111";
const VERSION = "44444444-4444-4444-8444-444444444444";
const SHIP_RUN = "66666666-6666-4666-8666-000000000001";

async function published() {
  const studio = createFakeStudioDeps({ githubLogin: "octocat", guest: false });
  const spec = sampleSpec(PROJECT);
  const compiled = createFakeCompiler().compile(spec, "preview");
  if (!compiled.ok) throw new Error("expected a compile");
  await studio.store.createProject({ id: PROJECT, name: "Paws", archetype: "landing" });
  studio.memory.registerRun("33333333-3333-4333-8333-333333333333");
  await studio.store.commitVersion({
    id: VERSION,
    projectId: PROJECT,
    parentVersionId: null,
    runId: "33333333-3333-4333-8333-333333333333",
    label: "First version",
    spec,
    specHash: compiled.manifest.specHash,
    outputHash: compiled.manifest.outputHash,
    kitVersion: FAKE_KIT_VERSION,
    mode: "fallback",
    status: "checked",
    checks: null,
  });
  const slug = "Ab3_Ab3_Ab3_Ab3_Ab3_Ab";
  const result = await studio.store.publish({
    projectId: PROJECT,
    versionId: VERSION,
    runId: SHIP_RUN,
    specHash: compiled.manifest.specHash,
    outputHash: compiled.manifest.outputHash,
    kitVersion: FAKE_KIT_VERSION,
    slug,
    expiresAt: new Date(Date.now() + 3 * 86_400_000),
  });
  if (!result.ok) throw new Error(`expected a publication: ${result.refusal}`);
  return { studio, slug, publication: result.value };
}

function parts(
  studio: Awaited<ReturnType<typeof published>>["studio"],
  options: { compiler?: ProjectCompiler; now?: Date } = {},
): SharedPageParts {
  return {
    reader: () => Promise.resolve(studio.memory.reader),
    compiler: () => options.compiler ?? createFakeCompiler(),
    checker: () => createFakeChecker(),
    gate: () => createFakePublishGate(),
    now: () => options.now ?? new Date(),
  };
}

function otherBytes(): ProjectCompiler {
  const base = createFakeCompiler();
  return {
    ...base,
    compile(spec, target, assets) {
      const compiled = base.compile(spec, target, assets);
      if (!compiled.ok) return compiled;
      const files = compiled.files.map((file) =>
        file.path === "index.html"
          ? {
              ...file,
              content: `${file.content}<!-- changed -->`,
              sha256: sha256Hex(`${file.content}<!-- changed -->`),
            }
          : file,
      );
      return {
        ...compiled,
        files,
        manifest: { ...compiled.manifest, outputHash: "d".repeat(64) },
      };
    },
  };
}

describe("the shared page shell", () => {
  it("frames a live link through the hosted content route with its author and expiry", async () => {
    const { studio, slug, publication } = await published();
    const page = await resolveSharedPage(slug, parts(studio));
    expect(page).toMatchObject({
      kind: "live",
      author: "octocat",
      expiresAt: publication.expiresAt,
      rechecked: false,
      bundle: {
        slug,
        basePath: `/api/studio/content/${slug}/`,
        entry: "index.html",
        outputHash: publication.outputHash,
      },
    });
  });

  it("shows the same not-available state for unknown, expired, suspended and revoked links", async () => {
    const { studio, slug, publication } = await published();
    expect(await resolveSharedPage("Zz9_Zz9_Zz9_Zz9_Zz9_Zz", parts(studio))).toEqual({
      kind: "missing",
    });
    expect(await resolveSharedPage("not a slug", parts(studio))).toEqual({ kind: "missing" });
    expect(
      await resolveSharedPage(
        slug,
        parts(studio, { now: new Date(Date.parse(publication.expiresAt) + 1) }),
      ),
    ).toEqual({ kind: "missing" });
    studio.memory.suspend(slug, "Reported by several visitors");
    expect(await resolveSharedPage(slug, parts(studio))).toEqual({ kind: "missing" });
    const again = await published();
    await again.studio.store.revokePublication(again.publication.id);
    expect(await resolveSharedPage(again.slug, parts(again.studio))).toEqual({ kind: "missing" });
  });

  it("withholds other bytes from the same kit and re-gates a newer kit's rendering", async () => {
    const { studio, slug } = await published();
    expect(await resolveSharedPage(slug, parts(studio, { compiler: otherBytes() }))).toEqual({
      kind: "missing",
    });
    const newer = await resolveSharedPage(
      slug,
      parts(studio, { compiler: createFakeCompiler(undefined, { kitVersion: "0.0.2" }) }),
    );
    expect(newer).toMatchObject({ kind: "live", rechecked: true, bundle: { kitVersion: "0.0.2" } });
  });

  it("treats a reader that is not wired yet as not available", async () => {
    const page = await resolveSharedPage("Ab3_Ab3_Ab3_Ab3_Ab3_Ab", {
      ...parts(createFakeStudioDeps()),
      reader: () => Promise.reject(new Error("not implemented")),
    });
    expect(page).toEqual({ kind: "missing" });
  });
});
