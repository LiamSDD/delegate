import {
  ARCHETYPES,
  EXPORT_ONLY_PATHS,
  ProjectManifestSchema,
  ProjectSpecSchema,
  servedFiles,
  type ProjectSpec,
} from "@delegate/studio";
import { exportHash, outputHash, sha256Hex } from "@delegate/studio/node";
import { describe, expect, it } from "vitest";

import { compileProject, KIT_JS_PATH } from "./compile";
import { createKitCompiler, isKitReady, KIT_VERSION } from "./index";
import { KIT_JS } from "./runtime/kit-js.generated";
import { datasetFor, SALES_TABLE, scaffoldSpec, tablesFor } from "./testing/fixtures";

const dataset = datasetFor(SALES_TABLE);
const datasets = tablesFor([[dataset, SALES_TABLE]]);

function specFor(archetype: (typeof ARCHETYPES)[number]): ProjectSpec {
  return scaffoldSpec(archetype, archetype === "dashboard" ? { datasets: [dataset] } : {});
}

function shuffled(value: unknown, seed: { next: number }): unknown {
  if (Array.isArray(value)) return value.map((item) => shuffled(item, seed));
  if (value === null || typeof value !== "object") return value;
  const entries = Object.entries(value);
  for (let index = entries.length - 1; index > 0; index -= 1) {
    seed.next = (seed.next * 1_103_515_245 + 12_345) % 2_147_483_648;
    const swap = seed.next % (index + 1);
    const current = entries[index];
    const other = entries[swap];
    if (current !== undefined && other !== undefined) {
      entries[index] = other;
      entries[swap] = current;
    }
  }
  return Object.fromEntries(entries.map(([key, item]) => [key, shuffled(item, seed)]));
}

describe("compile", () => {
  it("is ready, with a real semver kit version", () => {
    expect(isKitReady()).toBe(true);
    expect(KIT_VERSION).toMatch(/^[1-9]\d*\.\d+\.\d+$/);
    expect(createKitCompiler().kitVersion).toBe(KIT_VERSION);
    expect(createKitCompiler().appRuntime()).not.toBeNull();
  });

  it("gives the same output hash across 50 runs and across key order", () => {
    for (const archetype of ARCHETYPES) {
      const spec = specFor(archetype);
      const first = compileProject(spec, "preview", { datasets });
      if (!first.ok) throw new Error(JSON.stringify(first.issues));
      for (let run = 0; run < 50; run += 1) {
        const again = compileProject(
          run % 2 === 0 ? spec : (shuffled(spec, { next: run + 1 }) as ProjectSpec),
          "preview",
          { datasets },
        );
        expect(again.ok && again.manifest.outputHash, `${archetype} run ${String(run)}`).toBe(
          first.manifest.outputHash,
        );
      }
    }
  });

  for (const archetype of ARCHETYPES)
    it(`${archetype}: preview and export serve the same bytes, and the export hash covers the export-only files`, () => {
      const spec = specFor(archetype);
      const preview = compileProject(spec, "preview", { datasets });
      const exported = compileProject(spec, "export", { datasets });
      if (!preview.ok || !exported.ok) throw new Error("did not compile");
      expect(ProjectManifestSchema.safeParse(preview.manifest).success).toBe(true);
      const withoutReadme = {
        ...exported.manifest,
        files: exported.manifest.files.filter((file) => file.path !== "README.md"),
      };
      expect(ProjectManifestSchema.safeParse(withoutReadme).success).toBe(true);
      expect(
        ProjectManifestSchema.safeParse(exported.manifest).success,
        "FILE_PATH_PATTERN has no capitals, so README.md (an EXPORT_ONLY_PATH) cannot parse yet",
      ).toBe(false);
      const served = servedFiles(exported.files);
      expect(served.map((file) => [file.path, file.content])).toEqual(
        preview.files.map((file) => [file.path, file.content]),
      );
      expect(preview.manifest.outputHash).toBe(exported.manifest.outputHash);
      expect(preview.manifest.outputHash).toBe(outputHash(preview.files));
      expect(preview.manifest.exportHash).toBeNull();
      expect(exported.manifest.exportHash).toBe(exportHash(exported.files));
      expect(exported.manifest.exportHash).not.toBe(exported.manifest.outputHash);
      expect(exported.files.map((file) => file.path)).toEqual(
        expect.arrayContaining(["site.json", "README.md"]),
      );
      expect(
        exported.files.some(
          (file) => file.path === "delegate.json" || file.path === "delegate-ai.json",
        ),
      ).toBe(false);
      expect(
        preview.files.some((file) => (EXPORT_ONLY_PATHS as readonly string[]).includes(file.path)),
      ).toBe(false);
      expect(
        ProjectSpecSchema.parse(
          JSON.parse(exported.files.find((file) => file.path === "site.json")?.content ?? "{}"),
        ),
      ).toEqual(ProjectSpecSchema.parse(spec));
    });

  it("writes one page per page, one stylesheet and one pinned script, all sorted, all with relative URLs", () => {
    const spec = specFor("business");
    const result = compileProject(spec, "preview");
    if (!result.ok) throw new Error("did not compile");
    expect(result.files.map((file) => file.path)).toEqual([
      "about/index.html",
      "assets/kit.css",
      "assets/kit.js",
      "contact/index.html",
      "index.html",
      "services/index.html",
    ]);
    expect(result.manifest.executable).toEqual([{ path: KIT_JS_PATH, sha256: sha256Hex(KIT_JS) }]);
    expect(result.manifest.pages.map((page) => page.file)).toEqual([
      "index.html",
      "services/index.html",
      "about/index.html",
      "contact/index.html",
    ]);
    for (const file of result.files) {
      expect(file.sha256).toBe(sha256Hex(file.content));
      expect(file.bytes).toBe(new TextEncoder().encode(file.content).byteLength);
      expect(file.mediaType).not.toMatch(/font|image/);
    }
    const about = result.files.find((file) => file.path === "about/index.html")?.content ?? "";
    expect(about).toContain('href="../assets/kit.css"');
    expect(about).toContain('src="../assets/kit.js"');
    expect(about).toContain('href="../index.html"');
    expect(about).not.toMatch(/(?:src|href)="(?:https?:)?\/\/(?!.*data-kit-link)/);
  });

  it("draws the chart from the CSV rows into the compiled bytes, in preview and in export", () => {
    const spec = specFor("dashboard");
    for (const target of ["preview", "export"] as const) {
      const result = compileProject(spec, target, { datasets });
      if (!result.ok) throw new Error(JSON.stringify(result.issues));
      const page = result.files.find((file) => file.path === "index.html")?.content ?? "";
      expect(page).toContain('<svg class="k-chart-svg"');
      expect(page).toMatch(/<title>North: 41,400<\/title>/);
      expect(page).toMatch(/<title>South: 31,750<\/title>/);
      expect(page).toMatch(/<title>Online: 7,450<\/title>/);
      expect(page).toContain("80,600");
    }
  });

  it("refuses to compile a dataset it was not given, or rows that are not the ones the spec names", () => {
    const spec = specFor("dashboard");
    const missing = compileProject(spec, "preview");
    expect(missing.ok ? [] : missing.issues.map((issue) => issue.code)).toEqual([
      "dataset_missing",
    ]);
    const other = { ...SALES_TABLE, rows: SALES_TABLE.rows.slice(1) };
    const swapped = compileProject(spec, "preview", {
      datasets: new Map([[dataset.blobSha256, other]]),
    });
    expect(swapped.ok ? [] : swapped.issues.map((issue) => issue.code)).toEqual([
      "dataset_missing",
    ]);
  });

  it("returns issues instead of throwing for anything it is handed", () => {
    const spec = specFor("landing");
    const inputs: unknown[] = [
      null,
      42,
      {},
      { ...spec, pages: "nope" },
      { ...spec, theme: { themeId: "nope" } },
      { ...spec, kitVersion: "2.0.0" },
      { ...spec, pages: [{ ...spec.pages[0], path: "/assets" }] },
      { ...spec, name: "x".repeat(2_000_000) },
    ];
    for (const input of inputs) {
      const result = compileProject(input as ProjectSpec, "preview");
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.issues.length).toBeGreaterThan(0);
    }
  });

  it("checks that fields named by blocks belong to the bound collection or dataset", () => {
    const spec = specFor("dashboard");
    const broken: ProjectSpec = {
      ...spec,
      pages: spec.pages.map((page) => ({
        ...page,
        blocks: page.blocks.map((block) =>
          block.type === "chart" ? { ...block, slots: { ...block.slots, y: "region" } } : block,
        ),
      })),
    };
    const result = compileProject(broken, "preview", { datasets });
    expect(result.ok ? [] : result.issues.map((issue) => issue.code)).toContain("wrong_slot_type");
  });

  it("labels sample content with a visible ribbon", () => {
    const result = compileProject(specFor("portfolio"), "preview");
    if (!result.ok) throw new Error("did not compile");
    const page = result.files.find((file) => file.path === "index.html")?.content ?? "";
    expect(page).toContain('data-sample="true"');
    expect(page).toContain('<span class="k-sample-badge">Sample content</span>');
  });

  it("describes every page to search engines and link previews", () => {
    const spec = specFor("business");
    const described: ProjectSpec = {
      ...spec,
      description: 'Dog walks in Leeds, "rain or shine" <every> day of the week for busy owners.',
      pages: spec.pages.map((page, index) =>
        index === 1 ? { ...page, description: "Prices for solo and group walks." } : page,
      ),
    };
    const result = compileProject(described, "preview");
    if (!result.ok) throw new Error("did not compile");
    const home = result.files.find((file) => file.path === "index.html")?.content ?? "";
    expect(home).toContain(
      '<meta name="description" content="Dog walks in Leeds, &quot;rain or shine&quot; &lt;every&gt; day of the week for busy owners." />',
    );
    expect(home).toContain('<meta property="og:type" content="website" />');
    expect(home).toContain(
      `<meta property="og:title" content="${spec.name.replace(/&/g, "&amp;")}" />`,
    );
    expect(home).toContain('<meta property="og:locale" content="en" />');
    expect(home).toContain('<meta name="twitter:card" content="summary" />');
    const second = described.pages[1];
    if (second === undefined) return;
    const inner =
      result.files.find((file) => file.path === `${second.path.slice(1)}/index.html`)?.content ??
      "";
    expect(inner).toContain(
      '<meta name="description" content="Prices for solo and group walks." />',
    );
  });

  it("falls back to the page's own supporting sentence and clips long descriptions", () => {
    const spec = specFor("landing");
    const long = `${"Friendly, insured dog walks around Roundhay Park ".repeat(4)}end`;
    const withLead: ProjectSpec = {
      ...spec,
      pages: spec.pages.map((page) => ({
        ...page,
        blocks: page.blocks.map((block) =>
          block.type === "hero" ? { ...block, slots: { ...block.slots, subline: long } } : block,
        ),
      })),
    };
    const result = compileProject(withLead, "preview");
    if (!result.ok) throw new Error("did not compile");
    const home = result.files.find((file) => file.path === "index.html")?.content ?? "";
    const match = /<meta name="description" content="([^"]*)"/.exec(home);
    expect(match?.[1]?.startsWith("Friendly, insured dog walks")).toBe(true);
    expect(match?.[1]?.endsWith("…")).toBe(true);
    expect(match?.[1]?.length ?? 0).toBeLessThanOrEqual(160);
  });
});
