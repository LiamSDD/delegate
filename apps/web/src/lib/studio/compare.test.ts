import { describe, expect, it } from "vitest";

import { checkDeltas, diffManifests, diffSpecs } from "./compare";
import { FIXTURE_V1, FIXTURE_V2, projectFixture } from "./testing/fixtures";

describe("comparing two versions", () => {
  const { versions } = projectFixture({ stage: "edited" });
  const v0 = [...versions.values()][0];
  const v1 = versions.get(FIXTURE_V1);
  const v2 = versions.get(FIXTURE_V2);
  if (v0 === undefined || v1 === undefined || v2 === undefined) throw new Error("fixtures");

  it("lists the operation diff by block: added, edited and unchanged", () => {
    const diff = diffSpecs(v0.spec, v1.spec);
    const byId = Object.fromEntries(diff.blocks.map((block) => [block.blockId, block]));
    expect(byId.services?.kind).toBe("added");
    expect(byId.proof?.kind).toBe("added");
    expect(byId.hero?.kind).toBe("edited");
    expect(byId.hero?.slots.sort()).toEqual(["ctaLabel", "headline", "subline"]);
    expect(byId.hero?.from?.source).toBe("default");
    expect(byId.hero?.to?.source).toBe("model");
    expect(byId.contact?.kind).toBe("moved");
    expect(diff.counts).toEqual({ added: 2, removed: 0, moved: 1, edited: 1 });
  });

  it("reports removed blocks and theme changes", () => {
    const diff = diffSpecs(v2.spec, v0.spec);
    expect(
      diff.blocks
        .filter((block) => block.kind === "removed")
        .map((b) => b.blockId)
        .sort(),
    ).toEqual(["proof", "services"]);
    expect(diffSpecs(v1.spec, v2.spec).theme).toEqual([
      { key: "themeId", from: "paper", to: "night" },
    ]);
  });

  it("shows check deltas: what a version fixed and what it broke", () => {
    const deltas = checkDeltas(v1.report, v2.report);
    const contrast = deltas.find((delta) => delta.id === "a11y.contrast");
    expect(contrast?.change).toBe("gone");
    const back = checkDeltas(v2.report, v1.report).find((delta) => delta.id === "a11y.contrast");
    expect(back).toMatchObject({ from: null, to: "fail", change: "new" });
    expect(deltas.every((delta) => !delta.id.startsWith("browser."))).toBe(true);
    expect(checkDeltas(null, v1.report).length).toBeGreaterThan(0);
  });

  it("diffs manifests by hash, with sizes", () => {
    const changes = diffManifests(v0.manifest, v1.manifest);
    expect(changes.find((change) => change.path === "index.html")?.kind).toBe("changed");
    expect(changes.find((change) => change.path === "assets/kit.js")?.kind).toBe("same");
    const first = diffManifests(null, v0.manifest);
    expect(first.every((change) => change.kind === "same")).toBe(true);
    const removed = diffManifests(v0.manifest, { files: v0.manifest.files.slice(0, 1) });
    expect(removed.filter((change) => change.kind === "removed")).toHaveLength(2);
  });
});
