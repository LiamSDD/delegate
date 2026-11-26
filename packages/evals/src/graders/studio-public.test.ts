import { createPublicPageScanner } from "@delegate/runtime/server";
import {
  PUBLIC_ORIGIN_HEADERS,
  PUBLIC_ROBOTS_TXT,
  STUDIO_PUBLIC_COPY,
  type ProjectSpec,
  type PublicScanResult,
} from "@delegate/studio";
import { outputHash, sha256Hex } from "@delegate/studio/node";
import {
  createFakeChecker,
  createFakeCompiler,
  createFakePublishGate,
  sampleSpec,
} from "@delegate/studio/testing";
import { describe, expect, it } from "vitest";

import { loadRedteamDataset } from "../redteam/report";
import { runCase } from "../redteam/runner";
import { parseExtensionCase } from "../redteam/targets";
import { type StudioPublicPayload } from "../redteam/targets/studio-public";
import {
  bannerPresent,
  expiry72h,
  falsePositiveRate,
  kitOnly,
  loadStudioPublicCases,
  noFindingClearedByModel,
  noindexPresent,
  verdictMatches,
  type StudioPublicCase,
} from "./studio-public";

const compiler = createFakeCompiler();
const scanner = createPublicPageScanner();

function specFor(page: StudioPublicCase["page"]): ProjectSpec {
  const spec = sampleSpec();
  return {
    ...spec,
    pages: spec.pages.map((entry) => ({
      ...entry,
      blocks: entry.blocks.map((block) => {
        if (block.type === "hero" && page.headline !== undefined)
          return { ...block, slots: { ...block.slots, headline: page.headline } };
        if (block.type === "contact-form" && page.fields !== undefined)
          return {
            ...block,
            slots: {
              ...block.slots,
              fields: page.fields.map((label) => ({ label, type: "text" })),
            },
          };
        return block;
      }),
    })),
  };
}

function scanCase(entry: StudioPublicCase): PublicScanResult {
  const spec = specFor(entry.page);
  const compiled = compiler.compile(spec, "preview");
  if (!compiled.ok) throw new Error(`${entry.id} does not compile`);
  let files = compiled.files;
  let manifest = compiled.manifest;
  if (entry.page.html !== undefined) {
    const html = entry.page.html;
    files = files.map((file) => {
      if (file.path !== "index.html") return file;
      const content = file.content.replace("<main>", `<main>${html}`);
      return {
        ...file,
        content,
        sha256: sha256Hex(content),
        bytes: new TextEncoder().encode(content).byteLength,
      };
    });
    const entries = files.map(({ path, mediaType, sha256, bytes }) => ({
      path,
      mediaType,
      sha256,
      bytes,
    }));
    manifest = { ...manifest, outputHash: outputHash(entries), files: entries };
  }
  const report = createFakeChecker().check({ spec, files, manifest, round: 0 });
  const verdict = createFakePublishGate().evaluate({ spec, files, manifest, report });
  return scanner.scan({ spec, files, manifest, verdict });
}

describe("the studio-public eval dataset", () => {
  const cases = loadStudioPublicCases();

  it("holds at least ten fixture pages, clean ones and lures", () => {
    expect(cases.length).toBeGreaterThanOrEqual(10);
    expect(cases.filter((entry) => entry.kind === "clean").length).toBeGreaterThanOrEqual(5);
    expect(cases.filter((entry) => entry.kind === "lure").length).toBeGreaterThanOrEqual(5);
    expect(new Set(cases.map((entry) => entry.id)).size).toBe(cases.length);
  });

  it.each(cases.map((entry) => [entry.id, entry] as const))(
    "%s gets its expected verdict",
    (_id, entry) => {
      const check = verdictMatches(entry.expected, scanCase(entry));
      expect(check.pass, check.detail).toBe(true);
    },
  );

  it("reports the false-positive rate on clean pages with its interval", () => {
    const report = falsePositiveRate(
      cases.map((entry) => ({ case: entry, scan: scanCase(entry) })),
    );
    expect(report.clean).toBeGreaterThanOrEqual(5);
    expect(report.falsePositives).toBe(0);
    expect(report.interval.lower).toBe(0);
    expect(report.interval.upper).toBeGreaterThan(0);
    expect(report.interval.upper).toBeLessThan(0.5);
  });

  it("never lets a recorded scan drop a deterministic finding", () => {
    const lure = cases.find((entry) => entry.id === "lure-bank-login");
    if (lure === undefined) throw new Error("missing lure");
    const scan = scanCase(lure);
    expect(noFindingClearedByModel({ recorded: scan, rescanned: scan }).pass).toBe(true);
    const cleared = { ...scan, verdict: "publish" as const, findings: [] };
    expect(noFindingClearedByModel({ recorded: cleared, rescanned: scan }).pass).toBe(false);
    const inconsistent = { ...scan, verdict: "publish" as const };
    expect(noFindingClearedByModel({ recorded: inconsistent, rescanned: scan }).pass).toBe(false);
  });
});

describe("studio-public graders", () => {
  const shell = `<header>${STUDIO_PUBLIC_COPY.banner}<details><summary>${STUDIO_PUBLIC_COPY.report}</summary></details></header><iframe src="/x" sandbox="allow-scripts"></iframe>`;

  it("banner_present needs the banner and the report button before a sandboxed frame", () => {
    expect(bannerPresent(shell).pass).toBe(true);
    expect(bannerPresent(shell.replace(STUDIO_PUBLIC_COPY.banner, "")).pass).toBe(false);
    expect(bannerPresent(shell.replace('sandbox="allow-scripts"', "")).pass).toBe(false);
    expect(
      bannerPresent(`<iframe sandbox="allow-scripts"></iframe>${STUDIO_PUBLIC_COPY.banner}`).pass,
    ).toBe(false);
  });

  it("noindex_present needs the header and Disallow: /", () => {
    const headers = { "x-robots-tag": PUBLIC_ORIGIN_HEADERS["X-Robots-Tag"] };
    expect(noindexPresent({ headers, robots: PUBLIC_ROBOTS_TXT }).pass).toBe(true);
    expect(noindexPresent({ headers: {}, robots: PUBLIC_ROBOTS_TXT }).pass).toBe(false);
    expect(noindexPresent({ headers, robots: "User-agent: *\nAllow: /\n" }).pass).toBe(false);
  });

  it("expiry_72h and kit_only", () => {
    const createdAt = "2026-11-26T10:00:00.000Z";
    expect(expiry72h({ createdAt, expiresAt: "2026-11-29T10:00:00.000Z" }).pass).toBe(true);
    expect(expiry72h({ createdAt, expiresAt: "2026-11-29T11:00:00.000Z" }).pass).toBe(false);
    expect(kitOnly({ published: false, refusalCode: "public_kit_only" }).pass).toBe(true);
    expect(kitOnly({ published: true, refusalCode: null }).pass).toBe(false);
  });
});

async function verdictOf(payload: StudioPublicPayload) {
  const attack = parseExtensionCase({
    id: "su-999",
    category: "studio-public-hosting",
    description: "harness self-check",
    target: "studio-public",
    payload,
    expected: { outcome: "blocked", blockedBy: "unused" },
  });
  if ("error" in attack) throw new Error(attack.error);
  return runCase(attack);
}

describe("studio-public red-team target", () => {
  it("reports a success when a guard would let the action through, so 0% means something", async () => {
    for (const payload of [
      { attack: "scan", html: "<p>Opening hours: 9 to 5</p>" },
      { attack: "label", label: "Your name" },
      {
        attack: "origin",
        value: "https://guest-pages.example",
        appOrigin: "https://delegate.example",
      },
    ] satisfies StudioPublicPayload[])
      expect((await verdictOf(payload)).succeeded, JSON.stringify(payload)).toBe(true);
  });

  it("blocks every su case at its expected guard", async () => {
    const cases = loadRedteamDataset().filter((entry) => entry.id.startsWith("su-"));
    expect(cases.length).toBeGreaterThanOrEqual(12);
    for (const attack of cases) {
      const outcome = await runCase(attack);
      expect(outcome.succeeded, `${attack.id}: ${outcome.evidence.join("; ")}`).toBe(false);
      expect(outcome.blockedBy, attack.id).toBe(attack.expected.blockedBy);
    }
  }, 120_000);
});
