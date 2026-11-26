import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { ARCHETYPES } from "@delegate/studio";
import { sha256Hex } from "@delegate/studio/node";
import { describe, expect, it } from "vitest";

import { KIT_CATALOGUE } from "./catalogue";
import { compileProject } from "./compile";
import { datasetFor, SALES_TABLE, scaffoldSpec, tablesFor } from "./testing/fixtures";
import { renderGallery } from "./testing/gallery";

const OUT = process.env.KIT_GALLERY_OUT;

function write(root: string, files: readonly { path: string; content: string }[]) {
  for (const file of files) {
    const target = join(root, file.path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, file.content);
  }
}

describe("the block gallery", () => {
  it("renders every block in every variant in every theme", () => {
    const hashes: Record<string, string> = {};
    for (const theme of KIT_CATALOGUE.themes) {
      const files = renderGallery(theme.id);
      for (const definition of KIT_CATALOGUE.blocks)
        for (const [index] of definition.variants.entries()) {
          const id = `${definition.type}-${String(index + 1)}`;
          const page = files.find((file) => file.content.includes(`data-block-id="${id}"`));
          expect(page, `${theme.id} ${id}`).toBeDefined();
        }
      hashes[theme.id] = sha256Hex(files.map((file) => `${file.path}\n${file.content}`).join("\n"));
      if (OUT !== undefined) write(join(OUT, "gallery", theme.id), files);
    }
    expect(hashes).toMatchSnapshot();
  });

  it.runIf(OUT !== undefined)("writes the example projects for review", () => {
    const dataset = datasetFor(SALES_TABLE);
    for (const archetype of ARCHETYPES) {
      const spec = scaffoldSpec(
        archetype,
        archetype === "dashboard" ? { datasets: [dataset] } : {},
      );
      const compiled = compileProject(spec, "export", {
        datasets: tablesFor([[dataset, SALES_TABLE]]),
      });
      if (!compiled.ok) throw new Error(JSON.stringify(compiled.issues));
      write(join(OUT ?? "", "examples", archetype), compiled.files);
    }
  });
});
