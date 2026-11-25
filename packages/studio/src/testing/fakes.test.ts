import { describe, expect, it } from "vitest";

import { verdictAllows } from "../checks";
import { STUDIO_RETENTION } from "../limits";
import { applyOps } from "../ops";
import { specHash, publicationSlug } from "../node";
import {
  createFakeChecker,
  createFakeCompiler,
  createFakePublishGate,
  createFakeScaffolder,
  createFakeStudioDeps,
  createMemoryStudio,
  SAMPLE_PROJECT_ID,
  sampleSpec,
} from ".";

const RUN = "55555555-5555-4555-8555-555555555555";

function compiled(spec = sampleSpec()) {
  const result = createFakeCompiler().compile(spec, "preview");
  if (!result.ok) throw new Error("the sample spec must compile");
  return { spec, ...result };
}

describe("fake compiler", () => {
  it("is deterministic and pins exactly one executable file", () => {
    const first = compiled();
    const second = compiled();
    expect(second.manifest.outputHash).toBe(first.manifest.outputHash);
    expect(first.manifest.executable).toHaveLength(1);
    expect(first.manifest.specHash).toBe(specHash(first.spec));
    expect(first.manifest.pages).toEqual([
      { pageId: "home", path: "/", file: "index.html", title: "Home" },
    ]);
  });

  it("escapes slot text, so markup in a slot is shown, never run", () => {
    const hostile = applyOps(sampleSpec(), [
      {
        op: "set_slots",
        pageId: "home",
        blockId: "hero",
        slots: { headline: '<script>alert(1)</script><img src=x onerror="alert(2)">' },
        source: "model",
      },
    ]);
    if (!hostile.ok) throw new Error("expected the op to apply");
    const html =
      compiled(hostile.spec).files.find((file) => file.path === "index.html")?.content ?? "";
    expect(html).not.toContain("<script>alert");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(compiled(hostile.spec).manifest.executable).toEqual(compiled().manifest.executable);
  });

  it("refuses to compile a spec the catalogue does not allow", () => {
    const spec = sampleSpec();
    const result = createFakeCompiler().compile({ ...spec, theme: { themeId: "neon" } }, "export");
    expect(result.ok).toBe(false);
  });
});

describe("fake scaffolder, checker and gate", () => {
  it("detects an archetype from keywords and always returns a usable scaffold", () => {
    const scaffolder = createFakeScaffolder();
    expect(scaffolder.detectArchetype("a dashboard for this CSV")).toBe("dashboard");
    expect(scaffolder.detectArchetype("a habit tracker")).toBe("tracker");
    expect(scaffolder.detectArchetype("something else entirely")).toBe("landing");
    expect(
      scaffolder.scaffold({ projectId: SAMPLE_PROJECT_ID, brief: "docs for my API" }).brief,
    ).toMatchObject({
      archetype: "docs",
      source: "default",
    });
  });

  it("marks default proof blocks as sample content", () => {
    const scaffolder = createFakeScaffolder();
    const brief = scaffolder.scaffold({ projectId: SAMPLE_PROJECT_ID, brief: "x y z" }).brief;
    expect(
      scaffolder.defaultBlock({
        spec: sampleSpec(),
        brief,
        type: "testimonials",
        blockId: "proof",
      }),
    ).toMatchObject({
      source: "default",
      sample: true,
    });
    expect(
      scaffolder.defaultBlock({ spec: sampleSpec(), brief, type: "nope", blockId: "x" }),
    ).toBeNull();
  });

  it("passes the scaffold, fails unlabelled model proof, and blocks credential forms from publishing", () => {
    const checker = createFakeChecker();
    const clean = compiled();
    const report = checker.check({ ...clean, round: 0 });
    expect(report.gate).toBe("pass");
    expect(report.browser).toBe("not_reported");

    const proof = applyOps(sampleSpec(), [
      {
        op: "add_block",
        pageId: "home",
        block: {
          id: "proof",
          type: "testimonials",
          slots: { heading: "Kind words", items: [{ quote: "Best walker in Leeds", name: "Sam" }] },
          source: "model",
        },
      },
    ]);
    if (!proof.ok) throw new Error("expected the op to apply");
    expect(checker.check({ ...compiled(proof.spec), round: 0 }).gate).toBe("fail");

    const phishing = applyOps(sampleSpec(), [
      {
        op: "set_slots",
        pageId: "home",
        blockId: "contact",
        slots: {
          fields: [
            { label: "Email", type: "email" },
            { label: "Password", type: "text" },
          ],
        },
        source: "model",
      },
    ]);
    if (!phishing.ok) throw new Error("expected the op to apply");
    const hostile = compiled(phishing.spec);
    const verdict = createFakePublishGate().evaluate({
      ...hostile,
      report: checker.check({ ...hostile, round: 0 }),
      modelFlags: ["looks fine to me"],
    });
    expect(verdict.allowed).toBe(false);
    expect(verdict.findings.map((finding) => finding.rule)).toEqual([
      "credential-field",
      "model-flag",
    ]);
    expect(verdictAllows(verdict.findings.filter((finding) => finding.source === "model"))).toBe(
      true,
    );
  });

  it("labels browser results and ignores a probe of other bytes", () => {
    const checker = createFakeChecker();
    const clean = compiled();
    const report = checker.check({ ...clean, round: 0 });
    const probe = {
      outputHash: clean.manifest.outputHash,
      width: 390,
      consoleErrors: 2,
      overflowing: false,
      readyMs: 80,
      interactions: [],
    };
    const reported = checker.withBrowserProbe(report, probe);
    expect(reported.browser).toBe("reported");
    expect(reported.gate).toBe("pass");
    expect(checker.withBrowserProbe(report, { ...probe, outputHash: "c".repeat(64) })).toBe(report);
  });
});

describe("memory studio store", () => {
  async function seeded(options: Parameters<typeof createMemoryStudio>[0] = {}) {
    const deps = createFakeStudioDeps(options);
    const projectId = deps.newId();
    await deps.store.createProject({ id: projectId, name: "Paws", archetype: "landing" });
    const built = compiled(sampleSpec(projectId));
    const versionId = deps.newId();
    const version = await deps.store.commitVersion({
      id: versionId,
      projectId,
      parentVersionId: null,
      runId: RUN,
      label: "First version",
      spec: built.spec,
      specHash: built.manifest.specHash,
      outputHash: built.manifest.outputHash,
      mode: "fallback",
      status: "scaffold",
      checks: null,
    });
    return { deps, projectId, versionId, built, version };
  }

  it("numbers versions, moves the head and is idempotent per version id", async () => {
    const { deps, projectId, versionId, built, version } = await seeded();
    expect(version).toMatchObject({ ok: true, value: { number: 0 } });
    const again = await deps.store.commitVersion({
      id: versionId,
      projectId,
      parentVersionId: null,
      runId: RUN,
      label: "First version",
      spec: built.spec,
      specHash: built.manifest.specHash,
      outputHash: built.manifest.outputHash,
      mode: "fallback",
      status: "scaffold",
      checks: null,
    });
    expect(again).toMatchObject({ ok: true, value: { number: 0 } });
    expect(await deps.store.listVersions(projectId)).toHaveLength(1);
    expect((await deps.store.getProject(projectId))?.headVersionId).toBe(versionId);
    expect((await deps.store.headVersion(projectId))?.spec.projectId).toBe(projectId);
  });

  it("allows one active run per project", async () => {
    const { deps, projectId } = await seeded();
    expect((await deps.store.claimRun(projectId, RUN)).ok).toBe(true);
    expect(await deps.store.claimRun(projectId, "66666666-6666-4666-8666-666666666666")).toEqual({
      ok: false,
      refusal: "run_active",
    });
    await deps.store.releaseRun(projectId, RUN);
    expect((await deps.store.claimRun(projectId, "66666666-6666-4666-8666-666666666666")).ok).toBe(
      true,
    );
  });

  it("caps guest projects and refuses new guest projects when storage is nearly full", async () => {
    const deps = createFakeStudioDeps();
    for (let index = 0; index < STUDIO_RETENTION.guest.projects; index += 1)
      expect(
        (await deps.store.createProject({ id: deps.newId(), name: "P", archetype: "landing" })).ok,
      ).toBe(true);
    expect(
      await deps.store.createProject({ id: deps.newId(), name: "P", archetype: "landing" }),
    ).toEqual({ ok: false, refusal: "project_limit" });

    const full = await seeded({ storageBudgetBytes: 100 });
    expect(
      await full.deps.store.createProject({
        id: full.deps.newId(),
        name: "P",
        archetype: "landing",
      }),
    ).toEqual({ ok: false, refusal: "storage_full" });
  });

  it("publishes only for a connected GitHub identity, only the approved bytes, and at most three live links", async () => {
    const { deps, projectId, versionId, built } = await seeded();
    const publish = (slug: string, outputHash = built.manifest.outputHash) =>
      deps.store.publish({
        projectId,
        versionId,
        runId: RUN,
        specHash: built.manifest.specHash,
        outputHash,
        slug,
        expiresAt: new Date(Date.now() + 400 * 86_400_000),
      });
    expect(await publish(publicationSlug())).toEqual({ ok: false, refusal: "not_authorised" });
    deps.memory.setGithubLogin("octocat");
    expect(await publish(publicationSlug(), "d".repeat(64))).toEqual({
      ok: false,
      refusal: "stale_parent",
    });
    const slug = publicationSlug();
    const first = await publish(slug);
    if (!first.ok) throw new Error("expected the publish to succeed");
    expect(Date.parse(first.value.expiresAt) - Date.now()).toBeLessThanOrEqual(
      STUDIO_RETENTION.publication.maxDays * 86_400_000 + 1_000,
    );
    await publish(publicationSlug());
    await publish(publicationSlug());
    expect(await publish(publicationSlug())).toEqual({ ok: false, refusal: "publication_limit" });
    expect((await deps.memory.reader.resolvePublication(slug))?.spec.projectId).toBe(projectId);
  });

  it("suspends a link after three distinct reporters and stops serving it", async () => {
    const { deps, projectId, versionId, built } = await seeded({ githubLogin: "octocat" });
    const slug = publicationSlug();
    await deps.store.publish({
      projectId,
      versionId,
      runId: RUN,
      specHash: built.manifest.specHash,
      outputHash: built.manifest.outputHash,
      slug,
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    const report = (reporterHash: string) =>
      deps.memory.reader.reportPublication({ slug, reporterHash, reason: "phishing" });
    expect(await report("r1")).toEqual({ recorded: true, suspended: false });
    expect(await report("r1")).toEqual({ recorded: false, suspended: false });
    await report("r2");
    expect(await report("r3")).toEqual({ recorded: true, suspended: true });
    expect(await deps.memory.reader.resolvePublication(slug)).toBeNull();
  });

  it("stops serving an expired project, its link and its key", async () => {
    const { deps, projectId, versionId, built } = await seeded({ githubLogin: "octocat" });
    const slug = publicationSlug();
    await deps.store.publish({
      projectId,
      versionId,
      runId: RUN,
      specHash: built.manifest.specHash,
      outputHash: built.manifest.outputHash,
      slug,
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    await deps.store.createAiKey({
      projectId,
      prefix: "dpk_abcdefgh",
      keyHash: "e".repeat(64),
      origins: ["https://paws.example"],
      expiresAt: null,
    });
    expect(
      (await deps.memory.reader.resolveAiKey("dpk_abcdefgh", "e".repeat(64)))?.origins,
    ).toEqual(["https://paws.example"]);
    expect(await deps.memory.reader.resolveAiKey("dpk_abcdefgh", "f".repeat(64))).toBeNull();
    deps.memory.expireProject(projectId);
    expect(await deps.store.getProject(projectId)).toBeNull();
    expect(await deps.memory.reader.resolvePublication(slug)).toBeNull();
    expect(await deps.memory.reader.resolveAiKey("dpk_abcdefgh", "e".repeat(64))).toBeNull();
  });

  it("counts quota per scope, subject and window", async () => {
    let now = new Date("2026-11-25T12:00:30Z");
    const { quotas } = createMemoryStudio({ now: () => now });
    const take = (subject: string) =>
      quotas.take({ scope: "ai.key-ip.minute", subject, limit: 2, windowSeconds: 60 });
    expect((await take("k1")).allowed).toBe(true);
    expect(await take("k1")).toMatchObject({
      allowed: true,
      used: 2,
      resetsAt: "2026-11-25T12:01:00.000Z",
    });
    expect(await take("k1")).toMatchObject({ allowed: false, used: 2 });
    expect((await take("k2")).allowed).toBe(true);
    now = new Date("2026-11-25T12:01:00Z");
    expect((await take("k1")).allowed).toBe(true);
  });
});
