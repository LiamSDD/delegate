import {
  ARCHETYPE_KIND,
  STUDIO_LIMITS,
  applyOps,
  blockCount,
  blockDefinition,
  modelSlotDefinitions,
  parseStudioLink,
  validateSpec,
  type Block,
  type BlockDefinition,
  type Collection,
  type CollectionField,
  type KitCatalogue,
  type ProductBrief,
  type ProjectSpec,
  type Requirement,
  type ScalarSlot,
  type Scaffolder,
  type SpecIssue,
  type SpecOp,
} from "@delegate/studio";

import { type CollectionsAnswer, type ComposeAnswer, type EditAnswer } from "./schemas";

export interface KitParts {
  catalogue: KitCatalogue;
  scaffolder: Scaffolder;
}

export interface BlockRef {
  pageId: string;
  blockId: string;
}

export function isAppArchetype(spec: Pick<ProjectSpec, "archetype">): boolean {
  return ARCHETYPE_KIND[spec.archetype] === "app";
}

export function blockTypesFor(catalogue: KitCatalogue, spec: Pick<ProjectSpec, "archetype">) {
  return catalogue.blocks
    .filter((block) => block.archetypes.includes(spec.archetype))
    .map((block) => block.type);
}

export function needsModel(definition: BlockDefinition | undefined): boolean {
  return definition !== undefined && modelSlotDefinitions(definition).length > 0;
}

function issueKey(issue: SpecIssue): string {
  return [issue.code, issue.pageId ?? "", issue.blockId ?? "", issue.message].join("|");
}

export function newIssues(before: ProjectSpec, after: ProjectSpec, catalogue: KitCatalogue) {
  const known = new Set(validateSpec(before, catalogue).map(issueKey));
  return validateSpec(after, catalogue).filter((issue) => !known.has(issueKey(issue)));
}

export type CheckedOps = { ok: true; spec: ProjectSpec } | { ok: false };

export function checkOps(
  spec: ProjectSpec,
  ops: readonly SpecOp[],
  catalogue: KitCatalogue,
): CheckedOps {
  if (ops.length > STUDIO_LIMITS.opsPerUnit) return { ok: false };
  const applied = applyOps(spec, ops);
  if (!applied.ok) return { ok: false };
  return newIssues(spec, applied.spec, catalogue).length === 0
    ? { ok: true, spec: applied.spec }
    : { ok: false };
}

export function newBlockId(spec: ProjectSpec, pageId: string, type: string): string {
  const taken = new Set(spec.pages.find((page) => page.id === pageId)?.blocks.map((b) => b.id));
  const stem = type.slice(0, 28);
  if (!taken.has(stem)) return stem;
  for (let next = 2; ; next += 1) {
    const candidate = `${stem}-${String(next)}`;
    if (!taken.has(candidate)) return candidate;
  }
}

class Trial {
  spec: ProjectSpec;
  readonly ops: SpecOp[] = [];

  constructor(spec: ProjectSpec) {
    this.spec = spec;
  }

  push(op: SpecOp): boolean {
    const applied = applyOps(this.spec, [op]);
    if (!applied.ok) return false;
    this.spec = applied.spec;
    this.ops.push(op);
    return true;
  }

  page(pageId: string) {
    return this.spec.pages.find((page) => page.id === pageId);
  }
}

function withVariant(block: Block, definition: BlockDefinition, variant: string | undefined) {
  return variant !== undefined && definition.variants.includes(variant)
    ? { ...block, variant }
    : block;
}

function placeBlock(
  trial: Trial,
  kit: KitParts,
  brief: ProductBrief,
  ref: { pageId: string; type: string; variant?: string | undefined; index?: number | undefined },
): string | null {
  const definition = blockDefinition(kit.catalogue, ref.type);
  if (!definition?.archetypes.includes(trial.spec.archetype)) return null;
  const blockId = newBlockId(trial.spec, ref.pageId, ref.type);
  const made = kit.scaffolder.defaultBlock({
    spec: trial.spec,
    brief,
    type: ref.type,
    blockId,
  });
  if (made === null) return null;
  const block = withVariant({ ...made, id: blockId }, definition, ref.variant);
  return trial.push({
    op: "add_block",
    pageId: ref.pageId,
    block,
    ...(ref.index === undefined ? {} : { index: ref.index }),
  })
    ? blockId
    : null;
}

function buildStructure(
  spec: ProjectSpec,
  answer: ComposeAnswer,
  kit: KitParts,
  brief: ProductBrief,
  excluded: ReadonlySet<string>,
): { trial: Trial; added: Set<string> } {
  const trial = new Trial(spec);
  const added = new Set<string>();
  const home = spec.pages.find((page) => page.path === "/");
  const [first, ...others] = answer.pages;
  const homeId = home?.id ?? first?.id ?? "home";
  const mapId = (id: string) => (id === first?.id ? homeId : id);
  const wanted = new Map<string, { title: string; nav: boolean; path: string }>();
  if (first !== undefined) wanted.set(homeId, { title: first.title, nav: first.nav, path: "/" });
  for (const page of others) {
    if (wanted.has(page.id) || page.id === homeId) continue;
    wanted.set(page.id, { title: page.title, nav: page.nav, path: `/${page.id}` });
  }
  const blocksFor = new Map<string, ComposeAnswer["blocks"]>();
  for (const block of answer.blocks) {
    const pageId = mapId(block.page);
    if (!wanted.has(pageId)) continue;
    blocksFor.set(pageId, [...(blocksFor.get(pageId) ?? []), block]);
  }
  for (const pageId of [...wanted.keys()])
    if (pageId !== homeId && (blocksFor.get(pageId)?.length ?? 0) === 0) wanted.delete(pageId);

  [...wanted.entries()].forEach(([pageId, page], index) => {
    const existing = trial.page(pageId);
    if (existing === undefined) {
      if (
        !trial.push({
          op: "add_page",
          page: { id: pageId, path: page.path, title: page.title, showInNav: page.nav },
          index,
        })
      )
        wanted.delete(pageId);
      return;
    }
    if (existing.title !== page.title || existing.showInNav !== page.nav)
      trial.push({ op: "update_page", pageId, title: page.title, showInNav: page.nav });
  });
  for (const page of spec.pages)
    if (!wanted.has(page.id)) trial.push({ op: "remove_page", pageId: page.id });
  [...wanted.keys()].forEach((pageId, index) => {
    if (trial.spec.pages[index]?.id !== pageId) trial.push({ op: "move_page", pageId, index });
  });

  for (const pageId of wanted.keys()) {
    const answerBlocks = blocksFor.get(pageId) ?? [];
    if (answerBlocks.length === 0) continue;
    const used = new Set<string>();
    const order: string[] = [];
    const perType = new Map<string, number>();
    for (const wantedBlock of answerBlocks) {
      const definition = blockDefinition(kit.catalogue, wantedBlock.type);
      if (definition === undefined) continue;
      const count = perType.get(wantedBlock.type) ?? 0;
      if (definition.maxPerPage !== undefined && count >= definition.maxPerPage) continue;
      const kept = trial
        .page(pageId)
        ?.blocks.find((block) => block.type === wantedBlock.type && !used.has(block.id));
      if (kept !== undefined) {
        used.add(kept.id);
        order.push(kept.id);
        perType.set(wantedBlock.type, count + 1);
        const variant = wantedBlock.variant;
        if (
          variant !== undefined &&
          variant !== kept.variant &&
          definition.variants.includes(variant)
        )
          trial.push({ op: "set_variant", pageId, blockId: kept.id, variant });
        continue;
      }
      if (blockCount(trial.spec) >= STUDIO_LIMITS.createBlocks) continue;
      const candidate = newBlockId(trial.spec, pageId, wantedBlock.type);
      if (excluded.has(`${pageId}/${candidate}`)) continue;
      const blockId = placeBlock(trial, kit, brief, {
        pageId,
        type: wantedBlock.type,
        variant: wantedBlock.variant,
      });
      if (blockId === null) continue;
      used.add(blockId);
      added.add(`${pageId}/${blockId}`);
      order.push(blockId);
      perType.set(wantedBlock.type, count + 1);
    }
    for (const block of trial.page(pageId)?.blocks ?? [])
      if (!used.has(block.id)) trial.push({ op: "remove_block", pageId, blockId: block.id });
    order.forEach((blockId, index) => {
      if (trial.page(pageId)?.blocks[index]?.id !== blockId)
        trial.push({ op: "move_block", pageId, blockId, index });
    });
  }
  for (const op of relinkOps(trial.spec, kit, brief)) trial.push(op);
  return { trial, added };
}

function dangling(spec: ProjectSpec, pageId: string, raw: unknown): boolean {
  if (typeof raw !== "string") return false;
  const parsed = parseStudioLink(raw);
  if (!parsed.ok) return false;
  const link = parsed.link;
  if (link.kind !== "anchor" && link.kind !== "page") return false;
  const page = spec.pages.find(
    (candidate) => candidate.id === (link.kind === "anchor" ? pageId : link.pageId),
  );
  if (page === undefined) return true;
  return link.anchor !== undefined && !page.blocks.some((block) => block.id === link.anchor);
}

export function relinkOps(spec: ProjectSpec, kit: KitParts, brief: ProductBrief): SpecOp[] {
  const ops: SpecOp[] = [];
  for (const page of spec.pages)
    for (const block of page.blocks) {
      const definition = blockDefinition(kit.catalogue, block.type);
      const broken = (definition?.slots ?? []).filter(
        (slot) =>
          slot.kind === "link" &&
          slot.filledBy === "code" &&
          dangling(spec, page.id, block.slots[slot.name]),
      );
      if (broken.length === 0) continue;
      const fresh = kit.scaffolder.defaultBlock({
        spec,
        brief,
        type: block.type,
        blockId: block.id,
      });
      const slots = Object.fromEntries(
        broken.flatMap((slot) => {
          const value = fresh?.slots[slot.name];
          return typeof value === "string" && !dangling(spec, page.id, value)
            ? [[slot.name, value] as const]
            : [];
        }),
      );
      if (Object.keys(slots).length === 0) continue;
      ops.push({
        op: "set_slots",
        pageId: page.id,
        blockId: block.id,
        slots,
        source: block.source,
        ...(block.sample === true ? { sample: true } : {}),
      });
    }
  return ops;
}

export function structureOps(
  spec: ProjectSpec,
  answer: ComposeAnswer,
  kit: KitParts,
  brief: ProductBrief,
): SpecOp[] | null {
  const excluded = new Set<string>();
  for (let round = 0; round < 4; round += 1) {
    const { trial, added } = buildStructure(spec, answer, kit, brief, excluded);
    if (blockCount(trial.spec) === 0) return null;
    const issues = newIssues(spec, trial.spec, kit.catalogue);
    if (issues.length === 0) return trial.ops;
    const blamed = issues
      .map((issue) => `${issue.pageId ?? ""}/${issue.blockId ?? ""}`)
      .filter((key) => added.has(key));
    if (blamed.length === 0) return null;
    for (const key of blamed) excluded.add(key);
  }
  return null;
}

function seedValue(field: CollectionField, value: ScalarSlot): ScalarSlot | undefined {
  switch (field.type) {
    case "number":
      return typeof value === "number" && Number.isFinite(value) ? value : undefined;
    case "boolean":
      return typeof value === "boolean" ? value : undefined;
    case "select":
      return typeof value === "string" && field.options?.includes(value) === true
        ? value
        : undefined;
    case "date":
      return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : undefined;
    case "text":
      return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
  }
}

export function collectionOps(answer: CollectionsAnswer): SpecOp[] {
  return answer.collections.map((collection): SpecOp => {
    const seen = new Set<string>();
    const fields: CollectionField[] = collection.fields
      .filter((field) => {
        if (seen.has(field.id)) return false;
        seen.add(field.id);
        return true;
      })
      .map((field) => ({
        id: field.id,
        label: field.label,
        type: field.type,
        ...(field.required === true ? { required: true } : {}),
        ...(field.type === "select" ? { options: field.options ?? ["Yes", "No"] } : {}),
      }));
    const seed = collection.rows.flatMap((row) => {
      const values: Collection["seed"][number] = {};
      fields.forEach((field, index) => {
        const cell = row[index];
        const value = cell === undefined ? undefined : seedValue(field, cell);
        if (value !== undefined) values[field.id] = value;
      });
      const complete = fields.every((field) => field.required !== true || field.id in values);
      return complete && Object.keys(values).length > 0 ? [values] : [];
    });
    return {
      op: "set_collection",
      collection: {
        id: collection.id,
        name: collection.name,
        fields,
        seed,
        ...(seed.length > 0 ? { sample: true } : {}),
      },
    };
  });
}

function covering(
  spec: ProjectSpec,
  catalogue: KitCatalogue,
  requirement: Requirement,
): BlockRef | "spec" | null {
  if (requirement.kind === "multi-page") return spec.pages.length > 1 ? "spec" : null;
  if (requirement.kind === "assistant") return spec.assistant.enabled ? "spec" : null;
  if (requirement.kind === "ai-feature") return spec.aiFeatures.length > 0 ? "spec" : null;
  for (const page of spec.pages)
    for (const block of page.blocks)
      if (blockDefinition(catalogue, block.type)?.satisfies.includes(requirement.kind) === true)
        return { pageId: page.id, blockId: block.id };
  return null;
}

export function coverageOp(spec: ProjectSpec, catalogue: KitCatalogue): SpecOp {
  const requirements = spec.requirements.map((requirement): Requirement => {
    const { pageId: _page, blockId: _block, ...rest } = requirement;
    const match = covering(spec, catalogue, requirement);
    if (match === null) return { ...rest, status: "unmet" };
    if (match === "spec") return { ...rest, status: "met" };
    return { ...rest, status: "met", pageId: match.pageId, blockId: match.blockId };
  });
  return { op: "set_requirements", requirements, unsupported: spec.unsupported };
}

export function withCoverage(
  spec: ProjectSpec,
  ops: readonly SpecOp[],
  catalogue: KitCatalogue,
): SpecOp[] {
  const applied = applyOps(spec, ops);
  if (!applied.ok) return [...ops];
  return [...ops, coverageOp(applied.spec, catalogue)];
}

function rewriteMarker(spec: ProjectSpec, ref: BlockRef): SpecOp | null {
  const block = spec.pages
    .find((page) => page.id === ref.pageId)
    ?.blocks.find((candidate) => candidate.id === ref.blockId);
  if (block === undefined) return null;
  return {
    op: "set_slots",
    pageId: ref.pageId,
    blockId: ref.blockId,
    slots: {},
    source: block.source,
    ...(block.sample === true ? { sample: true } : {}),
  };
}

export function editOps(
  spec: ProjectSpec,
  answer: EditAnswer,
  kit: KitParts,
  brief: ProductBrief,
): SpecOp[] | null {
  const trial = new Trial(spec);
  for (const op of answer.ops) {
    let pushed: boolean;
    switch (op.op) {
      case "add_page":
        pushed = trial.push({
          op: "add_page",
          page: { id: op.id, path: `/${op.id}`, title: op.title, showInNav: op.nav },
          ...(op.index === undefined ? {} : { index: op.index }),
        });
        break;
      case "update_page":
        pushed = trial.push({
          op: "update_page",
          pageId: op.page,
          ...(op.title === undefined ? {} : { title: op.title }),
          ...(op.nav === undefined ? {} : { showInNav: op.nav }),
        });
        break;
      case "remove_page":
        pushed = trial.push({ op: "remove_page", pageId: op.page });
        break;
      case "move_page":
        pushed = trial.push({ op: "move_page", pageId: op.page, index: op.index });
        break;
      case "add_block":
        pushed =
          placeBlock(trial, kit, brief, {
            pageId: op.page,
            type: op.type,
            variant: op.variant,
            index: op.index,
          }) !== null;
        break;
      case "remove_block":
        pushed = trial.push({ op: "remove_block", pageId: op.page, blockId: op.block });
        break;
      case "move_block":
        pushed = trial.push({
          op: "move_block",
          pageId: op.page,
          blockId: op.block,
          ...(op.toPage === undefined ? {} : { toPageId: op.toPage }),
          index: op.index,
        });
        break;
      case "set_variant": {
        const type = trial.page(op.page)?.blocks.find((block) => block.id === op.block)?.type;
        const definition = type === undefined ? undefined : blockDefinition(kit.catalogue, type);
        pushed =
          definition?.variants.includes(op.variant) === true &&
          trial.push({
            op: "set_variant",
            pageId: op.page,
            blockId: op.block,
            variant: op.variant,
          });
        break;
      }
      case "set_theme": {
        const theme = kit.catalogue.themes.find((candidate) => candidate.id === op.theme);
        const kept = trial.spec.theme.accent;
        const accent =
          op.accent ??
          (theme !== undefined && kept !== undefined && !theme.accents.includes(kept)
            ? theme.accents[0]
            : undefined);
        pushed = trial.push({
          op: "set_theme",
          theme: { themeId: op.theme, ...(accent === undefined ? {} : { accent }) },
        });
        break;
      }
      case "set_name":
        pushed = trial.push({ op: "set_meta", name: op.name });
        break;
      case "set_assistant":
        pushed = trial.push({
          op: "set_assistant",
          assistant: {
            enabled: op.enabled,
            ...(op.greeting === undefined ? {} : { greeting: op.greeting }),
          },
        });
        break;
    }
    if (!pushed) return null;
  }
  const already = new Set(
    changeFillTargets(trial.ops).map((ref) => `${ref.pageId}/${ref.blockId}`),
  );
  for (const ref of answer.rewrite) {
    const key = `${ref.page}/${ref.block}`;
    if (already.has(key) || already.size >= STUDIO_LIMITS.opsPerChange) continue;
    const marker = rewriteMarker(trial.spec, { pageId: ref.page, blockId: ref.block });
    if (marker === null || !trial.push(marker)) return null;
    already.add(key);
  }
  if (newIssues(spec, trial.spec, kit.catalogue).length > 0) return null;
  return trial.ops;
}

export function changeFillTargets(ops: readonly SpecOp[]): BlockRef[] {
  const targets = new Map<string, BlockRef>();
  for (const op of ops) {
    const ref =
      op.op === "add_block"
        ? { pageId: op.pageId, blockId: op.block.id }
        : op.op === "set_slots"
          ? { pageId: op.pageId, blockId: op.blockId }
          : null;
    if (ref !== null) targets.set(`${ref.pageId}/${ref.blockId}`, ref);
  }
  return [...targets.values()];
}
