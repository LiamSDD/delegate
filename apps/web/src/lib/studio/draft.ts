import {
  canonicalJson,
  STUDIO_LIMITS,
  type Block,
  type CreateChangeRequest,
  type Dataset,
  type DesignSpec,
  type Page,
  type ProjectSpec,
  type SlotItem,
  type SlotValue,
  type SpecOp,
} from "@delegate/studio";

export interface EditDraft {
  versionId: string;
  base: ProjectSpec;
  working: ProjectSpec;
  error: string | null;
  past: readonly ProjectSpec[];
  future: readonly ProjectSpec[];
}

export type ScalarValue = string | number | boolean;

export const DRAFT_HISTORY = 50;

export type DraftAction =
  | { type: "reset"; versionId: string; spec: ProjectSpec }
  | { type: "set_text"; pageId: string; blockId: string; slot: string; value: string }
  | { type: "set_slot"; pageId: string; blockId: string; slot: string; value: ScalarValue }
  | {
      type: "set_item";
      pageId: string;
      blockId: string;
      slot: string;
      index: number;
      field: string;
      value: ScalarValue;
    }
  | { type: "set_variant"; pageId: string; blockId: string; variant: string }
  | { type: "set_page"; pageId: string; showInNav: boolean }
  | { type: "undo" }
  | { type: "redo" }
  | {
      type: "set_item_text";
      pageId: string;
      blockId: string;
      slot: string;
      index: number;
      field: string;
      value: string;
    }
  | { type: "move_block"; pageId: string; blockId: string; delta: -1 | 1 }
  | { type: "remove_block"; pageId: string; blockId: string }
  | { type: "set_theme"; theme: Partial<DesignSpec> }
  | { type: "set_dataset"; dataset: Dataset }
  | { type: "discard" };

export function createDraft(versionId: string, spec: ProjectSpec): EditDraft {
  return { versionId, base: spec, working: spec, error: null, past: [], future: [] };
}

function sameKind(current: SlotValue | undefined, value: ScalarValue): boolean {
  return current === undefined || (!Array.isArray(current) && typeof current === typeof value);
}

function same(a: unknown, b: unknown): boolean {
  return canonicalJson(a) === canonicalJson(b);
}

function baseBlock(base: ProjectSpec, pageId: string, blockId: string): Block | undefined {
  return base.pages
    .find((page) => page.id === pageId)
    ?.blocks.find((block) => block.id === blockId);
}

function withSlot(
  draft: EditDraft,
  pageId: string,
  blockId: string,
  slot: string,
  update: (current: SlotValue | undefined) => SlotValue | undefined,
): ProjectSpec {
  const original = baseBlock(draft.base, pageId, blockId);
  return {
    ...draft.working,
    pages: draft.working.pages.map((page) =>
      page.id !== pageId
        ? page
        : {
            ...page,
            blocks: page.blocks.map((block) => {
              if (block.id !== blockId) return block;
              const value = update(block.slots[slot]);
              if (value === undefined) return block;
              const slots = { ...block.slots, [slot]: value };
              if (original !== undefined && same(slots, original.slots)) return original;
              const { sample: _sample, ...rest } = block;
              return { ...rest, slots, source: "user" };
            }),
          },
    ),
  };
}

function moveBlock(spec: ProjectSpec, pageId: string, blockId: string, delta: -1 | 1): ProjectSpec {
  return {
    ...spec,
    pages: spec.pages.map((page) => {
      if (page.id !== pageId) return page;
      const from = page.blocks.findIndex((block) => block.id === blockId);
      const to = from + delta;
      if (from === -1 || to < 0 || to >= page.blocks.length) return page;
      const blocks = [...page.blocks];
      const [moving] = blocks.splice(from, 1);
      if (moving === undefined) return page;
      blocks.splice(to, 0, moving);
      return { ...page, blocks };
    }),
  };
}

function apply(draft: EditDraft, action: DraftAction): ProjectSpec | EditDraft {
  switch (action.type) {
    case "reset":
      return createDraft(action.versionId, action.spec);
    case "discard":
      return { ...draft, working: draft.base, error: null, past: [], future: [] };
    case "undo": {
      const previous = draft.past.at(-1);
      if (previous === undefined) return draft;
      return {
        ...draft,
        working: previous,
        error: null,
        past: draft.past.slice(0, -1),
        future: [draft.working, ...draft.future].slice(0, DRAFT_HISTORY),
      };
    }
    case "redo": {
      const next = draft.future[0];
      if (next === undefined) return draft;
      return {
        ...draft,
        working: next,
        error: null,
        past: [...draft.past, draft.working].slice(-DRAFT_HISTORY),
        future: draft.future.slice(1),
      };
    }
    case "set_slot":
      return withSlot(draft, action.pageId, action.blockId, action.slot, (current) =>
        sameKind(current, action.value) ? action.value : undefined,
      );
    case "set_item":
      return withSlot(draft, action.pageId, action.blockId, action.slot, (current) => {
        if (!Array.isArray(current)) return undefined;
        const item = current[action.index];
        if (item === undefined) return undefined;
        const before = item[action.field];
        if (before !== undefined && typeof before !== typeof action.value) return undefined;
        return current.map((entry, index): SlotItem =>
          index === action.index ? { ...entry, [action.field]: action.value } : entry,
        );
      });
    case "set_variant":
      return {
        ...draft.working,
        pages: draft.working.pages.map((page) =>
          page.id !== action.pageId
            ? page
            : {
                ...page,
                blocks: page.blocks.map((block) =>
                  block.id === action.blockId ? { ...block, variant: action.variant } : block,
                ),
              },
        ),
      };
    case "set_page":
      return {
        ...draft.working,
        pages: draft.working.pages.map((page) =>
          page.id === action.pageId ? { ...page, showInNav: action.showInNav } : page,
        ),
      };
    case "set_text":
      return withSlot(draft, action.pageId, action.blockId, action.slot, (current) =>
        typeof current === "string" || current === undefined ? action.value : undefined,
      );
    case "set_item_text":
      return withSlot(draft, action.pageId, action.blockId, action.slot, (current) => {
        if (!Array.isArray(current)) return undefined;
        const item = current[action.index];
        if (item === undefined || typeof item[action.field] !== "string") return undefined;
        return current.map((entry, index): SlotItem =>
          index === action.index ? { ...entry, [action.field]: action.value } : entry,
        );
      });
    case "move_block":
      return moveBlock(draft.working, action.pageId, action.blockId, action.delta);
    case "remove_block":
      return {
        ...draft.working,
        pages: draft.working.pages.map((page) =>
          page.id !== action.pageId
            ? page
            : { ...page, blocks: page.blocks.filter((block) => block.id !== action.blockId) },
        ),
      };
    case "set_theme": {
      const theme = { ...draft.working.theme, ...action.theme };
      return { ...draft.working, theme: same(theme, draft.base.theme) ? draft.base.theme : theme };
    }
    case "set_dataset": {
      const exists = draft.working.datasets.some((dataset) => dataset.id === action.dataset.id);
      if (!exists && draft.working.datasets.length >= STUDIO_LIMITS.datasets) return draft;
      return {
        ...draft.working,
        datasets: exists
          ? draft.working.datasets.map((dataset) =>
              dataset.id === action.dataset.id ? action.dataset : dataset,
            )
          : [...draft.working.datasets, action.dataset],
      };
    }
  }
}

export const DRAFT_LIMIT_MESSAGE = `One save holds up to ${String(STUDIO_LIMITS.directEditOps)} edits. Save these first, then carry on.`;

export function draftReducer(draft: EditDraft, action: DraftAction): EditDraft {
  const next = apply(draft, action);
  if ("base" in next) return next;
  if (same(next, draft.working)) return draft;
  const candidate: EditDraft = {
    ...draft,
    working: next,
    error: null,
    past: [...draft.past, draft.working].slice(-DRAFT_HISTORY),
    future: [],
  };
  if (draftOps(candidate).length > STUDIO_LIMITS.directEditOps)
    return { ...draft, error: DRAFT_LIMIT_MESSAGE };
  return candidate;
}

function orderOps(pageId: string, current: string[], target: readonly string[]): SpecOp[] {
  const ops: SpecOp[] = [];
  const order = [...current];
  target.forEach((blockId, index) => {
    if (order[index] === blockId) return;
    const from = order.indexOf(blockId);
    if (from === -1) return;
    order.splice(from, 1);
    order.splice(index, 0, blockId);
    ops.push({ op: "move_block", pageId, blockId, index });
  });
  return ops;
}

function pageOps(base: Page, working: Page): SpecOp[] {
  const kept = new Set(working.blocks.map((block) => block.id));
  const removals: SpecOp[] = base.blocks
    .filter((block) => !kept.has(block.id))
    .map((block) => ({ op: "remove_block", pageId: base.id, blockId: block.id }));
  const remaining = base.blocks.filter((block) => kept.has(block.id)).map((block) => block.id);
  const moves = orderOps(
    base.id,
    remaining,
    working.blocks.map((block) => block.id),
  );
  const slots: SpecOp[] = [];
  const variants: SpecOp[] = [];
  for (const block of working.blocks) {
    const before = base.blocks.find((candidate) => candidate.id === block.id);
    if (before === undefined) continue;
    if (block.variant !== undefined && block.variant !== before.variant)
      variants.push({
        op: "set_variant",
        pageId: base.id,
        blockId: block.id,
        variant: block.variant,
      });
    const changed = Object.fromEntries(
      Object.entries(block.slots).filter(([name, value]) => !same(value, before.slots[name])),
    );
    if (Object.keys(changed).length > 0)
      slots.push({
        op: "set_slots",
        pageId: base.id,
        blockId: block.id,
        slots: changed,
        source: "user",
      });
  }
  const nav: SpecOp[] =
    working.showInNav === base.showInNav
      ? []
      : [{ op: "update_page", pageId: base.id, showInNav: working.showInNav }];
  return [...removals, ...moves, ...variants, ...slots, ...nav];
}

export function draftOps(draft: Pick<EditDraft, "base" | "working">): SpecOp[] {
  const { base, working } = draft;
  const ops: SpecOp[] = [];
  for (const page of working.pages) {
    const before = base.pages.find((candidate) => candidate.id === page.id);
    if (before !== undefined) ops.push(...pageOps(before, page));
  }
  if (!same(base.theme, working.theme)) {
    const changed = Object.fromEntries(
      Object.entries(working.theme).filter(
        ([key, value]) => !same(value, (base.theme as Record<string, unknown>)[key]),
      ),
    );
    ops.push({ op: "set_theme", theme: changed });
  }
  for (const dataset of working.datasets) {
    const before = base.datasets.find((candidate) => candidate.id === dataset.id);
    if (before === undefined || !same(before, dataset)) ops.push({ op: "set_dataset", dataset });
  }
  return ops;
}

export function isDirty(draft: EditDraft): boolean {
  return draftOps(draft).length > 0;
}

export function draftRequest(draft: EditDraft): CreateChangeRequest | null {
  const ops = draftOps(draft);
  if (ops.length === 0) return null;
  return { parentVersionId: draft.versionId, ops };
}

export function describeOp(op: SpecOp, spec: ProjectSpec): string {
  const title = (pageId: string) => spec.pages.find((page) => page.id === pageId)?.title ?? pageId;
  switch (op.op) {
    case "set_slots": {
      const names = Object.keys(op.slots);
      if (names.length === 1 && names[0] === "recipient")
        return `Set where the ${op.blockId} form sends messages on ${title(op.pageId)}`;
      return `Edited ${names.join(", ")} in ${op.blockId} on ${title(op.pageId)}`;
    }
    case "set_variant":
      return `Changed the layout of ${op.blockId} to ${op.variant} on ${title(op.pageId)}`;
    case "update_page":
      return op.showInNav === false
        ? `Hid ${title(op.pageId)} from the menu`
        : `Showed ${title(op.pageId)} in the menu`;
    case "move_block":
      return `Moved ${op.blockId} to position ${String(op.index + 1)} on ${title(op.pageId)}`;
    case "remove_block":
      return `Deleted ${op.blockId} from ${title(op.pageId)}`;
    case "set_theme":
      return `Changed the theme (${Object.keys(op.theme).join(", ")})`;
    case "set_dataset":
      return `Bound the dataset ${op.dataset.name}`;
    default:
      return op.op.replace(/_/g, " ");
  }
}
