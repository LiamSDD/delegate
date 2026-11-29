import {
  applyOps,
  canonicalJson,
  CreateChangeRequestSchema,
  STUDIO_LIMITS,
} from "@delegate/studio";
import { describe, expect, it } from "vitest";

import {
  createDraft,
  describeOp,
  DRAFT_LIMIT_MESSAGE,
  draftOps,
  draftReducer,
  draftRequest,
  isDirty,
  type DraftAction,
  type EditDraft,
} from "./draft";
import { builtSpec, FIXTURE_V1 } from "./testing/fixtures";

function run(draft: EditDraft, actions: DraftAction[]): EditDraft {
  return actions.reduce(draftReducer, draft);
}

function rebuilt(draft: EditDraft): string {
  const result = applyOps(draft.base, draftOps(draft));
  if (!result.ok) throw new Error(result.issues[0]?.message);
  return canonicalJson(result.spec);
}

describe("direct-edit draft", () => {
  const start = () => createDraft(FIXTURE_V1, builtSpec());

  it("turns five inline edits into one change request with the smallest set of operations", () => {
    const draft = run(start(), [
      { type: "set_text", pageId: "home", blockId: "hero", slot: "headline", value: "H" },
      { type: "set_text", pageId: "home", blockId: "hero", slot: "headline", value: "He" },
      { type: "set_text", pageId: "home", blockId: "hero", slot: "headline", value: "Hello" },
      { type: "set_text", pageId: "home", blockId: "hero", slot: "ctaLabel", value: "Book" },
      {
        type: "set_item_text",
        pageId: "home",
        blockId: "services",
        slot: "items",
        index: 0,
        field: "title",
        value: "Solo",
      },
    ]);
    const request = draftRequest(draft);
    expect(request).not.toBeNull();
    expect(CreateChangeRequestSchema.safeParse(request).success).toBe(true);
    expect(request?.parentVersionId).toBe(FIXTURE_V1);
    expect(request?.ops).toHaveLength(2);
    expect(request?.ops?.[0]).toMatchObject({
      op: "set_slots",
      blockId: "hero",
      source: "user",
      slots: { headline: "Hello", ctaLabel: "Book" },
    });
    expect(rebuilt(draft)).toBe(canonicalJson(draft.working));
  });

  it("creates no request after Discard, and none when an edit is typed back to the original", () => {
    const edited = run(start(), [
      { type: "set_text", pageId: "home", blockId: "hero", slot: "headline", value: "Changed" },
      { type: "remove_block", pageId: "home", blockId: "proof" },
    ]);
    expect(isDirty(edited)).toBe(true);
    const discarded = draftReducer(edited, { type: "discard" });
    expect(draftRequest(discarded)).toBeNull();

    const original = builtSpec().pages[0]?.blocks[0]?.slots.headline;
    const reverted = run(start(), [
      { type: "set_text", pageId: "home", blockId: "hero", slot: "headline", value: "x" },
      {
        type: "set_text",
        pageId: "home",
        blockId: "hero",
        slot: "headline",
        value: original as string,
      },
    ]);
    expect(draftRequest(reverted)).toBeNull();
    expect(reverted.working.pages[0]?.blocks[0]?.source).toBe("model");
  });

  it("expresses reordering, deletion and a theme change as operations that rebuild the same spec", () => {
    const draft = run(start(), [
      { type: "move_block", pageId: "home", blockId: "contact", delta: -1 },
      { type: "move_block", pageId: "home", blockId: "contact", delta: -1 },
      { type: "remove_block", pageId: "home", blockId: "proof" },
      { type: "set_theme", theme: { themeId: "night" } },
    ]);
    const ops = draftOps(draft);
    expect(ops.map((op) => op.op)).toEqual(["remove_block", "move_block", "set_theme"]);
    expect(draft.working.pages[0]?.blocks.map((block) => block.id)).toEqual([
      "hero",
      "contact",
      "services",
    ]);
    expect(rebuilt(draft)).toBe(canonicalJson(draft.working));
    expect(describeOp(ops[0] ?? { op: "set_meta" }, draft.base)).toContain("Deleted proof");
  });

  it("clears the sample flag of a block the visitor rewrote", () => {
    const draft = draftReducer(start(), {
      type: "set_item_text",
      pageId: "home",
      blockId: "proof",
      slot: "items",
      index: 0,
      field: "quote",
      value: "Brilliant with our nervous rescue.",
    });
    const proof = draft.working.pages[0]?.blocks.find((block) => block.id === "proof");
    expect(proof?.sample).toBeUndefined();
    expect(proof?.source).toBe("user");
    expect(rebuilt(draft)).toBe(canonicalJson(draft.working));
  });

  it("ignores moves past either end and edits of slots that are not text", () => {
    const draft = run(start(), [
      { type: "move_block", pageId: "home", blockId: "hero", delta: -1 },
      { type: "set_text", pageId: "home", blockId: "services", slot: "items", value: "x" },
    ]);
    expect(isDirty(draft)).toBe(false);
  });

  it(`refuses an edit that would need more than ${String(STUDIO_LIMITS.directEditOps)} operations`, () => {
    let draft = createDraft(FIXTURE_V1, {
      ...builtSpec(),
      pages: Array.from({ length: 5 }, (_, page) => ({
        id: `p${String(page)}`,
        path: page === 0 ? "/" : `/p${String(page)}`,
        title: `Page ${String(page)}`,
        showInNav: true,
        blocks: Array.from({ length: 5 }, (_, block) => ({
          id: `b${String(block)}`,
          type: "hero",
          slots: { headline: "x" },
          source: "model" as const,
        })),
      })),
    });
    for (let page = 0; page < 5; page += 1)
      for (let block = 0; block < 5; block += 1)
        draft = draftReducer(draft, {
          type: "set_text",
          pageId: `p${String(page)}`,
          blockId: `b${String(block)}`,
          slot: "headline",
          value: "y",
        });
    expect(draftOps(draft)).toHaveLength(STUDIO_LIMITS.directEditOps);
    expect(draft.error).toBe(DRAFT_LIMIT_MESSAGE);
    const request = draftRequest(draft);
    expect(CreateChangeRequestSchema.safeParse(request).success).toBe(true);
  });

  it("sets a form's recipient, a layout and the page's menu entry, and saves them as typed operations", () => {
    const draft = run(start(), [
      {
        type: "set_slot",
        pageId: "home",
        blockId: "contact",
        slot: "recipient",
        value: "mailto:walks@example.com",
      },
      { type: "set_variant", pageId: "home", blockId: "services", variant: "columns" },
      { type: "set_page", pageId: "home", showInNav: false },
    ]);
    const ops = draftOps(draft);
    expect(ops).toEqual(
      expect.arrayContaining([
        {
          op: "set_slots",
          pageId: "home",
          blockId: "contact",
          slots: { recipient: "mailto:walks@example.com" },
          source: "user",
        },
        { op: "set_variant", pageId: "home", blockId: "services", variant: "columns" },
        { op: "update_page", pageId: "home", showInNav: false },
      ]),
    );
    expect(CreateChangeRequestSchema.safeParse(draftRequest(draft)).success).toBe(true);
    expect(rebuilt(draft)).toBe(canonicalJson(draft.working));
    expect(ops.map((op) => describeOp(op, draft.base))).toEqual(
      expect.arrayContaining([
        "Set where the contact form sends messages on Home",
        "Changed the layout of services to columns on Home",
        "Hid Home from the menu",
      ]),
    );
  });

  it("refuses a value of another type than the slot holds", () => {
    const draft = run(start(), [
      { type: "set_slot", pageId: "home", blockId: "hero", slot: "headline", value: 3 },
    ]);
    expect(isDirty(draft)).toBe(false);
  });

  it("undoes and redoes edits inside the draft, and a new edit clears what can be redone", () => {
    const first = run(start(), [
      { type: "set_text", pageId: "home", blockId: "hero", slot: "headline", value: "One" },
      { type: "set_text", pageId: "home", blockId: "hero", slot: "headline", value: "Two" },
    ]);
    const undone = run(first, [{ type: "undo" }]);
    expect(undone.working.pages[0]?.blocks[0]?.slots.headline).toBe("One");
    expect(undone.future).toHaveLength(1);
    const redone = run(undone, [{ type: "redo" }]);
    expect(redone.working.pages[0]?.blocks[0]?.slots.headline).toBe("Two");
    const branched = run(undone, [
      { type: "set_text", pageId: "home", blockId: "hero", slot: "headline", value: "Three" },
    ]);
    expect(branched.future).toEqual([]);
    const back = run(branched, [{ type: "undo" }, { type: "undo" }, { type: "undo" }]);
    expect(isDirty(back)).toBe(false);
    expect(run(back, [{ type: "undo" }])).toBe(back);
  });
});
