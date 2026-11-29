import { describe, expect, it } from "vitest";

import { modelSlotsSchema, validateSpec } from "./catalogue";
import { STUDIO_LIMITS } from "./limits";
import { parseStudioLink } from "./links";
import { specHash, unitId } from "./node";
import {
  applyOps,
  canonicalJson,
  SPEC_OP_KINDS,
  SpecOpSchema,
  touchedBlocks,
  type SpecOp,
} from "./ops";
import { rebuildSpec } from "./rebuild";
import { emptySpec, fillCounts, generationMode, ProjectSpecSchema } from "./spec";
import {
  createFakeScaffolder,
  FAKE_CATALOGUE,
  FAKE_KIT_VERSION,
  SAMPLE_BRIEF,
  SAMPLE_PROJECT_ID,
  sampleSpec,
} from "./testing";

const base = () =>
  emptySpec({
    projectId: SAMPLE_PROJECT_ID,
    kitVersion: FAKE_KIT_VERSION,
    name: "Untitled",
    themeId: "paper",
  });

describe("applyOps", () => {
  it("builds the deterministic scaffold from an empty spec and the result is a valid spec", () => {
    const spec = sampleSpec();
    expect(ProjectSpecSchema.safeParse(spec).success).toBe(true);
    expect(validateSpec(spec, FAKE_CATALOGUE)).toEqual([]);
    expect(spec.pages[0]?.blocks.map((block) => block.type)).toEqual(["hero", "contact-form"]);
    expect(generationMode(fillCounts(spec))).toBe("fallback");
  });

  it("refuses the whole batch when one operation is invalid, and names it", () => {
    const result = applyOps(sampleSpec(), [
      { op: "set_meta", name: "Paws of Leeds" },
      { op: "remove_block", pageId: "home", blockId: "ghost" },
    ]);
    expect(result).toEqual({
      ok: false,
      issues: [
        { index: 1, op: "remove_block", code: "unknown_block", message: "No block ghost on home" },
      ],
    });
  });

  it("keeps the valid operations when asked to skip invalid ones", () => {
    const result = applyOps(
      sampleSpec(),
      [
        { op: "remove_page", pageId: "home" },
        { op: "set_meta", name: "Paws of Leeds" },
      ],
      { skipInvalid: true },
    );
    expect(result.ok && result.spec.name).toBe("Paws of Leeds");
    expect(result.ok && result.applied).toBe(1);
  });

  it("merges slots, records the fill source and clears a sample mark on rewrite", () => {
    const marked = applyOps(sampleSpec(), [
      {
        op: "set_slots",
        pageId: "home",
        blockId: "hero",
        slots: { subline: "x" },
        source: "model",
        sample: true,
      },
    ]);
    if (!marked.ok) throw new Error("expected the sample mark to apply");
    const rewritten = applyOps(marked.spec, [
      {
        op: "set_slots",
        pageId: "home",
        blockId: "hero",
        slots: { headline: "Walks your dog will love" },
        source: "user",
      },
    ]);
    if (!rewritten.ok) throw new Error("expected the rewrite to apply");
    const hero = rewritten.spec.pages[0]?.blocks[0];
    expect(hero?.slots).toMatchObject({ headline: "Walks your dog will love", subline: "x" });
    expect(hero?.source).toBe("user");
    expect(hero?.sample).toBeUndefined();
  });

  it("enforces the page and block limits", () => {
    const pages: SpecOp[] = Array.from({ length: STUDIO_LIMITS.pages + 1 }, (_, index) => ({
      op: "add_page",
      page: {
        id: `p${String(index)}`,
        path: index === 0 ? "/" : `/p${String(index)}`,
        title: "Page",
        showInNav: true,
      },
    }));
    const result = applyOps(base(), pages);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.issues.map((issue) => issue.code)).toEqual(["too_many_pages"]);
  });

  it("moves a block between pages and never duplicates ids", () => {
    const withAbout = applyOps(sampleSpec(), [
      { op: "add_page", page: { id: "about", path: "/about", title: "About", showInNav: true } },
      { op: "move_block", pageId: "home", blockId: "contact", toPageId: "about", index: 0 },
    ]);
    if (!withAbout.ok) throw new Error("expected the move to apply");
    expect(withAbout.spec.pages.map((page) => page.blocks.map((block) => block.id))).toEqual([
      ["hero"],
      ["contact"],
    ]);
  });

  it("has a schema for every operation kind and rejects unknown operations and extra keys", () => {
    expect(SPEC_OP_KINDS).toHaveLength(20);
    expect(SpecOpSchema.safeParse({ op: "run_script", code: "alert(1)" }).success).toBe(false);
    expect(
      SpecOpSchema.safeParse({ op: "remove_page", pageId: "home", dependency: "left-pad" }).success,
    ).toBe(false);
  });

  it("lists the blocks a batch touches, for patch minimality checks", () => {
    expect(
      touchedBlocks([
        { op: "set_slots", pageId: "home", blockId: "hero", slots: {}, source: "model" },
        { op: "set_variant", pageId: "home", blockId: "hero", variant: "split" },
        { op: "remove_block", pageId: "home", blockId: "contact" },
      ]),
    ).toEqual([
      { pageId: "home", blockId: "hero" },
      { pageId: "home", blockId: "contact" },
    ]);
  });
});

describe("hashes", () => {
  it("canonical JSON ignores key order and undefined values", () => {
    expect(canonicalJson({ b: 1, a: [{ d: undefined, c: "x" }] })).toBe('{"a":[{"c":"x"}],"b":1}');
  });

  it("the spec hash is stable across key order and changes with content", () => {
    const spec = sampleSpec();
    const shuffled = Object.fromEntries(Object.entries(spec).reverse());
    expect(specHash(ProjectSpecSchema.parse(shuffled))).toBe(specHash(spec));
    expect(specHash({ ...spec, name: "Other" })).not.toBe(specHash(spec));
  });

  it("a unit id depends on the step, the target, the input and the prompt version", () => {
    const unit = {
      step: "fill" as const,
      kind: "fill" as const,
      inputHash: "a".repeat(64),
      promptVersion: 1,
    };
    const id = unitId({ ...unit, target: { pageId: "home", blockId: "hero" } });
    expect(id).toMatch(/^u_[0-9a-f]{24}$/);
    expect(unitId({ ...unit, target: { pageId: "home", blockId: "hero" } })).toBe(id);
    expect(unitId({ ...unit, target: { pageId: "home", blockId: "faq" } })).not.toBe(id);
    expect(
      unitId({ ...unit, promptVersion: 2, target: { pageId: "home", blockId: "hero" } }),
    ).not.toBe(id);
  });
});

describe("rebuildSpec", () => {
  it("rebuilds a version from its settled units, so the log stays the source of truth", () => {
    const scaffold = createFakeScaffolder().scaffold({
      projectId: SAMPLE_PROJECT_ID,
      brief: SAMPLE_BRIEF,
    });
    const unit = (id: string, ops: SpecOp[]) => ({
      type: "studio.unit.settled",
      payload: {
        unitId: `u_${id.padStart(24, "0")}`,
        step: "fill",
        kind: "fill",
        source: "model",
        attempts: 1,
        modelsTried: 1,
        failures: [],
        ops,
      },
    });
    const events = [
      unit("1", scaffold.ops),
      { type: "usage.updated", payload: {} },
      unit("2", [
        {
          op: "set_slots",
          pageId: "home",
          blockId: "hero",
          slots: { headline: "Walks your dog will love" },
          source: "model",
        },
      ]),
      unit("2", [{ op: "set_meta", name: "A replayed duplicate is ignored" }]),
    ];
    const rebuilt = rebuildSpec(base(), events);
    expect(rebuilt.units).toBe(2);
    expect(rebuilt.skipped).toEqual([]);
    expect(rebuilt.spec.pages[0]?.blocks[0]?.slots.headline).toBe("Walks your dog will love");
    expect(rebuilt.spec.name).not.toBe("A replayed duplicate is ignored");
  });
});

describe("validateSpec", () => {
  it("rejects unknown block types, variants, slots and themes", () => {
    const spec = sampleSpec();
    const home = spec.pages[0];
    const hero = home?.blocks[0];
    if (home === undefined || hero === undefined) throw new Error("no hero");
    const broken = {
      ...spec,
      theme: { themeId: "neon" },
      pages: [
        {
          ...home,
          blocks: [
            { ...hero, variant: "exploding", slots: { ...hero.slots, onclick: "alert(1)" } },
            { ...hero, id: "tracker", type: "tracking-pixel" },
          ],
        },
      ],
    };
    expect(
      validateSpec(broken, FAKE_CATALOGUE)
        .map((issue) => issue.code)
        .sort(),
    ).toEqual(["unknown_block_type", "unknown_slot", "unknown_theme", "unknown_variant"]);
  });

  it("rejects script and data URLs, credentials, IP literals and unknown pages in link slots", () => {
    for (const href of [
      "javascript:alert(1)",
      "data:text/html,<script>1</script>",
      "http://example.com",
      ["https://user", "word@example.com"].join(":"),
      "https://192.168.0.1/admin",
      "https://2130706433/",
      "https://localhost/",
      "page:ghost",
      "//evil.example",
    ]) {
      const spec = applyOps(sampleSpec(), [
        {
          op: "set_slots",
          pageId: "home",
          blockId: "hero",
          slots: { ctaHref: href },
          source: "model",
        },
      ]);
      if (!spec.ok) throw new Error("expected the op to apply");
      expect(
        validateSpec(spec.spec, FAKE_CATALOGUE).map((issue) => issue.code),
        href,
      ).toEqual(href === "page:ghost" ? ["unknown_reference"] : ["link_not_allowed"]);
    }
    expect(parseStudioLink("https://example.com/pricing")).toMatchObject({ ok: true });
    expect(parseStudioLink("mailto:hello@example.com")).toMatchObject({ ok: true });
    expect(parseStudioLink("tel:+44 113 496 0000")).toMatchObject({ ok: true });
    expect(parseStudioLink("page:home#contact")).toEqual({
      ok: true,
      link: { kind: "page", pageId: "home", anchor: "contact" },
    });
  });

  it("flags a block limit per page, a missing home page and length limits", () => {
    const spec = applyOps(sampleSpec(), [
      { op: "update_page", pageId: "home", path: "/start" },
      {
        op: "add_block",
        pageId: "home",
        block: { id: "hero2", type: "hero", slots: { headline: "x".repeat(81) }, source: "model" },
      },
    ]);
    if (!spec.ok) throw new Error("expected the ops to apply");
    expect(
      validateSpec(spec.spec, FAKE_CATALOGUE)
        .map((issue) => issue.code)
        .sort(),
    ).toEqual(["missing_home_page", "slot_too_long", "too_many_of_block"]);
  });
});

describe("modelSlotsSchema", () => {
  const faq = FAKE_CATALOGUE.blocks.find((block) => block.type === "faq");
  const hero = FAKE_CATALOGUE.blocks.find((block) => block.type === "hero");
  if (faq === undefined || hero === undefined) throw new Error("fixture blocks missing");

  it("accepts exactly the slots a model may fill, with their limits", () => {
    const schema = modelSlotsSchema(faq);
    expect(
      schema.safeParse({
        heading: "Questions",
        items: [
          { question: "Do you walk in the rain?", answer: "Yes, with towels." },
          { question: "Which areas?", answer: "Headingley and Meanwood." },
        ],
      }).success,
    ).toBe(true);
    expect(schema.safeParse({ heading: "Questions", items: [] }).success).toBe(false);
  });

  it("refuses slots that code fills and anything a block does not declare", () => {
    const schema = modelSlotsSchema(hero);
    expect(schema.safeParse({ headline: "Hi", ctaHref: "https://evil.example" }).success).toBe(
      false,
    );
    expect(schema.safeParse({ headline: "Hi", script: "alert(1)" }).success).toBe(false);
    expect(schema.safeParse({ headline: "Hi" }).success).toBe(true);
  });
});
