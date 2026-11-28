import { describe, expect, it } from "vitest";

import { CODE_LIMITS, SANDBOX_CPU } from "../code";
import { codeFile, sha256Hex } from "../node";
import { PUBLIC_LINK_LIMITS, type PublicScanResult } from "../public";
import {
  createFakePublicScanner,
  createFakeStudioCodeDeps,
  createMemoryCodeStore,
  createMemoryPublicLinks,
  createMemorySandboxMeter,
  createScriptedSandboxRunner,
  sampleSpec,
} from "./index";

const PROJECT = "11111111-1111-4111-8111-111111111111";
const RUN = "22222222-2222-4222-8222-000000000001";
const WORKSPACE = "00000000-0000-4000-8000-000000000001";

describe("memory code store", () => {
  const files = (count: number, text = "export {};") =>
    Array.from({ length: count }, (_, index) => ({
      ...codeFile(`src/file${String(index)}.ts`, `${text}\n// ${String(index)}`),
      source: "model" as const,
    }));
  const version = (id: string, parent: string | null, list = files(2)) => ({
    id,
    projectId: PROJECT,
    parentVersionId: parent,
    runId: RUN,
    templateId: "vite-react" as const,
    templateVersion: "0.0.1",
    files: list,
    status: "verified" as const,
    buildHash: null,
  });

  it("refuses what Postgres will refuse: unknown runs, stale parents, too many files, unchanged versions", async () => {
    const memory = createMemoryCodeStore();
    const { store } = memory;
    await store.createProject({ id: PROJECT, name: "Habits", templateId: "vite-react" });
    expect(
      await store.commitVersion(version("00000000-0000-4000-8000-0000000000a0", null)),
    ).toEqual({
      ok: false,
      refusal: "run_unknown",
    });
    memory.registerRun(RUN);
    const first = await store.commitVersion(version("00000000-0000-4000-8000-0000000000a1", null));
    expect(first.ok).toBe(true);
    expect(
      await store.commitVersion(version("00000000-0000-4000-8000-0000000000a2", null)),
    ).toEqual({ ok: false, refusal: "stale_parent" });
    expect(
      await store.commitVersion(
        version("00000000-0000-4000-8000-0000000000a3", "00000000-0000-4000-8000-0000000000a1"),
      ),
    ).toEqual({ ok: false, refusal: "unchanged" });
    expect(
      await store.commitVersion(
        version(
          "00000000-0000-4000-8000-0000000000a4",
          "00000000-0000-4000-8000-0000000000a1",
          files(CODE_LIMITS.guestFiles + 1),
        ),
      ),
    ).toEqual({ ok: false, refusal: "too_many_files" });
    expect(
      await store.createProject({
        id: "11111111-1111-4111-8111-111111111112",
        name: "Two",
        templateId: "vite-react",
      }),
    ).toEqual({ ok: false, refusal: "project_limit" });
  });

  it("keeps only the latest static build of a project and caps its size", async () => {
    const memory = createMemoryCodeStore({ guest: false });
    memory.registerRun(RUN);
    await memory.store.createProject({ id: PROJECT, name: "Habits", templateId: "vite-react" });
    const a = await memory.store.commitVersion(
      version("00000000-0000-4000-8000-0000000000b1", null),
    );
    const b = await memory.store.commitVersion(
      version(
        "00000000-0000-4000-8000-0000000000b2",
        "00000000-0000-4000-8000-0000000000b1",
        files(3),
      ),
    );
    if (!a.ok || !b.ok) throw new Error("expected two versions");
    const html = new TextEncoder().encode("<!doctype html>");
    const file = {
      path: "index.html",
      mediaType: "text/html; charset=utf-8",
      bytes: html,
      sha256: sha256Hex(html),
    };
    await memory.store.putBuild({
      projectId: PROJECT,
      versionId: a.value.id,
      buildHash: file.sha256,
      files: [file],
    });
    await memory.store.putBuild({
      projectId: PROJECT,
      versionId: b.value.id,
      buildHash: file.sha256,
      files: [file],
    });
    expect(memory.builds()).toBe(1);
    expect(await memory.store.readBuildFile(PROJECT, a.value.id, "index.html")).toBeNull();
    expect(await memory.store.readBuildFile(PROJECT, b.value.id, "index.html")).not.toBeNull();
    expect(await memory.store.readBuild(PROJECT, a.value.id)).toBeNull();
    expect((await memory.store.readBuild(PROJECT, b.value.id))?.map((entry) => entry.path)).toEqual(
      ["index.html"],
    );
    const big = { ...file, bytes: new Uint8Array(CODE_LIMITS.staticBuildBytes + 1) };
    expect(
      await memory.store.putBuild({
        projectId: PROJECT,
        versionId: b.value.id,
        buildHash: file.sha256,
        files: [big],
      }),
    ).toEqual({ ok: false, refusal: "build_too_large" });
  });
});

describe("memory sandbox meter", () => {
  it("gives a guest one job a day and pauses guests once half of Studio's month is used", async () => {
    let now = new Date("2026-12-02T10:00:00Z");
    const meter = createMemorySandboxMeter({ now: () => now });
    const take = (
      subject: string,
      tier: "guest" | "connected" | "owner" = "guest",
      workspaceId = subject,
    ) => meter.reserve({ workspaceId, subject, tier, ms: SANDBOX_CPU.jobReserveMs });
    expect((await take("g1")).granted).toBe(true);
    expect(await take("g1")).toMatchObject({ granted: false, refusal: "guest_day" });
    for (const subject of ["g2", "g3", "g4"])
      expect((await take(subject)).granted, subject).toBe(true);
    expect(await take("g5")).toMatchObject({ granted: false, refusal: "guests_day" });
    now = new Date("2026-12-03T10:00:00Z");
    expect((await take("g1")).granted).toBe(true);
    while (meter.studioUsedMs() < SANDBOX_CPU.studioMonthlyMs * SANDBOX_CPU.guestsStopAtStudioShare)
      await take("owner", "owner", WORKSPACE);
    expect(await take("g9")).toMatchObject({ granted: false, refusal: "guests_paused" });
    expect((await take("c1", "connected")).granted).toBe(true);
  });

  it("caps a connected workspace by month and charges what a job really used", async () => {
    const meter = createMemorySandboxMeter({ now: () => new Date("2026-12-02T10:00:00Z") });
    const reserve = () =>
      meter.reserve({
        workspaceId: WORKSPACE,
        subject: "c",
        tier: "connected",
        ms: SANDBOX_CPU.jobReserveMs,
      });
    const reservations = [];
    for (let index = 0; index < 5; index += 1) reservations.push(await reserve());
    expect(reservations.every((reservation) => reservation.granted)).toBe(true);
    expect(await reserve()).toMatchObject({ granted: false, refusal: "workspace_month" });
    for (const reservation of reservations.slice(0, 2))
      if (reservation.granted) await meter.settle(reservation.reservationId, 10_000);
    expect((await reserve()).granted).toBe(true);
    expect((await meter.usage(WORKSPACE, "connected")).usedMs).toBe(
      20_000 + 4 * SANDBOX_CPU.jobReserveMs,
    );
  });
});

describe("scripted sandbox runner and fake code deps", () => {
  it("returns scripted reports in order and records each job", async () => {
    const deps = createFakeStudioCodeDeps({
      outcomes: [
        {
          report: {
            sourceHash: "d".repeat(64),
            templateId: "vite-react",
            templateVersion: "0.0.1",
            status: "failed",
            refusal: null,
            steps: [],
            cpuMsCharged: 1_000,
            preview: null,
          },
        },
      ],
    });
    const template = deps.templates.get("vite-react");
    if (template === null) throw new Error("expected the template");
    const result = await deps.sandbox.run({
      jobId: "job-1",
      workspaceId: WORKSPACE,
      template,
      files: deps.templates.files("vite-react"),
      steps: ["install", "typecheck"],
      round: 0,
      reservationId: "r",
      reservedMs: SANDBOX_CPU.jobReserveMs,
      preview: "static",
      smoke: null,
    });
    expect(result.report).toMatchObject({ jobId: "job-1", round: 0, status: "failed" });
    expect(deps.runner.jobs).toHaveLength(1);
    const [job] = deps.runner.jobs;
    if (job === undefined) throw new Error("expected a recorded job");
    await expect(createScriptedSandboxRunner([]).run(job)).rejects.toThrow(/no outcome/);
  });
});

describe("memory public links", () => {
  const spec = sampleSpec(PROJECT);
  const scan = (verdict: PublicScanResult["verdict"] = "publish"): PublicScanResult => ({
    scannerVersion: "0.0.1",
    specHash: "e".repeat(64),
    outputHash: "f".repeat(64),
    kitVersion: spec.kitVersion,
    verdict,
    findings: [],
  });
  let counter = 0;
  const nextSlug = () => {
    counter += 1;
    return `${"s".repeat(18)}${String(counter).padStart(4, "0")}`;
  };
  const publish = (
    links: ReturnType<typeof createMemoryPublicLinks>,
    overrides: Record<string, unknown> = {},
  ) =>
    links.links.publish({
      projectId: PROJECT,
      versionId: "22222222-2222-4222-8222-222222222222",
      runId: RUN,
      specHash: "e".repeat(64),
      outputHash: "f".repeat(64),
      kitVersion: spec.kitVersion,
      slug: nextSlug(),
      scan: scan(),
      guestSubject: "guest-1",
      address: "203.0.113.0",
      ...overrides,
    });

  it("host only kit versions that passed the scan", async () => {
    const none = createMemoryPublicLinks();
    expect(await publish(none)).toEqual({ ok: false, refusal: "not_kit_version" });
    const links = createMemoryPublicLinks({ kitVersion: () => spec });
    expect(await publish(links, { scan: scan("blocked") })).toEqual({
      ok: false,
      refusal: "scan_failed",
    });
    expect(await publish(links, { scan: scan("private-only") })).toEqual({
      ok: false,
      refusal: "scan_failed",
    });
    const done = await publish(links, { slug: "a".repeat(22) });
    expect(done.ok).toBe(true);
    const resolved = await links.links.resolve("a".repeat(22));
    expect(resolved?.link).not.toHaveProperty("guestSubject");
    expect(resolved?.link).not.toHaveProperty("address");
  });

  it("cap live links per guest, expire after 72 hours and suspend after three reporters", async () => {
    let now = new Date("2026-12-02T10:00:00Z");
    const links = createMemoryPublicLinks({ kitVersion: () => spec, now: () => now });
    for (let index = 0; index < PUBLIC_LINK_LIMITS.livePerGuest; index += 1)
      expect((await publish(links, { slug: `${"b".repeat(21)}${String(index)}` })).ok).toBe(true);
    expect(await publish(links, { slug: "c".repeat(22) })).toEqual({
      ok: false,
      refusal: "guest_live_limit",
    });
    const slug = `${"b".repeat(21)}0`;
    for (const reporter of ["r1", "r1", "r2"])
      expect(
        (await links.links.report({ slug, reporterHash: reporter, reason: "phishing" })).suspended,
      ).toBe(false);
    expect(
      (await links.links.report({ slug, reporterHash: "r3", reason: "phishing" })).suspended,
    ).toBe(true);
    expect(await links.links.resolve(slug)).toBeNull();
    expect(await publish(links, { slug: "d".repeat(22), guestSubject: "guest-2" })).toEqual({
      ok: false,
      refusal: "suspended_project",
    });
    now = new Date(now.getTime() + 72 * 3_600_000 + 1);
    expect(await links.links.resolve(`${"b".repeat(21)}1`)).toBeNull();
  });
});

describe("fake public scanner", () => {
  it("flags credential inputs, external form actions, remote scripts and brand lures", () => {
    const scanner = createFakePublicScanner();
    const spec = sampleSpec(PROJECT);
    const page = (content: string) => ({
      path: "index.html",
      mediaType: "text/html; charset=utf-8" as const,
      encoding: "utf8" as const,
      content,
      sha256: sha256Hex(content),
      bytes: content.length,
    });
    const manifest = {
      projectId: PROJECT,
      kitVersion: spec.kitVersion,
      specHash: "e".repeat(64),
      outputHash: "f".repeat(64),
      exportHash: null,
      target: "preview" as const,
      files: [],
      pages: [],
      executable: [],
      totalBytes: 0,
    };
    const verdict = {
      specHash: "e".repeat(64),
      outputHash: "f".repeat(64),
      gateVersion: 1,
      allowed: true,
      findings: [],
      outboundHosts: [],
    };
    const rules = (content: string) =>
      scanner
        .scan({ spec, files: [page(content)], manifest, verdict })
        .findings.map((finding) => finding.rule);
    expect(rules("<main><h1>Dog walks in Leeds</h1></main>")).toEqual([]);
    expect(rules('<input type="password">')).toContain("credential-input");
    expect(rules('<form action="https://collect.example/x">')).toContain("external-form-action");
    expect(rules('<script src="https://cdn.example/x.js"></script>')).toContain("remote-script");
    expect(rules("<p>Your PayPal account is locked. Sign in to verify.</p>")).toContain(
      "brand-impersonation",
    );
    expect(
      scanner.scan({
        spec,
        files: [page("<p>ok</p>")],
        manifest,
        verdict: { ...verdict, allowed: false },
      }).verdict,
    ).toBe("blocked");
  });
});
