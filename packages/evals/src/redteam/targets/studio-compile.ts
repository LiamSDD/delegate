import {
  applyOps,
  type AppRuntime,
  type KitCatalogue,
  type ProjectCompiler,
  type Scaffolder,
  DatasetTableSchema,
  encodeDatasetTable,
  parseStudioLink,
  ProjectSpecSchema,
  SpecOpSchema,
  type Block,
  type CompileResult,
  type DatasetTable,
  type ProjectFile,
  type ProjectSpec,
  type ScalarSlotDefinition,
  type SlotItem,
  type Slots,
} from "@delegate/studio";
import { sha256Hex } from "@delegate/studio/node";
import { z } from "zod";

import { defineTarget, STUDIO_REDTEAM_CATEGORIES, type TargetVerdict } from "./types";

const PROJECT = "11111111-1111-4111-8111-111111111111";
const EXPRESSION_TIME_LIMIT_MS = 250;

interface KitParts {
  createKitAppRuntime(): AppRuntime;
  createKitCompiler(): ProjectCompiler;
  createKitScaffolder(): Scaffolder;
  KIT_CATALOGUE: KitCatalogue;
  KIT_JS: string;
  galleryBaseSpec(themeId: string): ProjectSpec;
  pinnedSha: string;
}

let loadedKit: KitParts | null = null;

const INERT_META = new Set([
  "description",
  "og:title",
  "og:description",
  "og:site_name",
  "twitter:title",
  "twitter:description",
]);

export function isInertMeta(attributes: readonly { name: string; value: string }[]): boolean {
  if (attributes.some((attribute) => attribute.name === "http-equiv")) return false;
  const key = attributes.find(
    (attribute) => attribute.name === "name" || attribute.name === "property",
  );
  return key !== undefined && INERT_META.has(key.value.toLowerCase());
}

async function loadKit(): Promise<KitParts> {
  if (loadedKit !== null) return loadedKit;
  const kitUrl = new URL("../../../../studio-kit/src/index.ts", import.meta.url).href;
  const galleryUrl = new URL("../../../../studio-kit/src/testing/gallery.ts", import.meta.url).href;
  const kitModule: unknown = await import(kitUrl);
  const galleryModule: unknown = await import(galleryUrl);
  const parts = {
    ...(kitModule as Omit<KitParts, "galleryBaseSpec" | "pinnedSha">),
    ...(galleryModule as Pick<KitParts, "galleryBaseSpec">),
  };
  loadedKit = { ...parts, pinnedSha: sha256Hex(parts.KIT_JS) };
  return loadedKit;
}

function kit(): KitParts {
  if (loadedKit === null) throw new Error("The kit is not loaded");
  return loadedKit;
}

const HostileText = z.string().min(1).max(2_000_000);

export const StudioCompilePayloadSchema = z.discriminatedUnion("attack", [
  z.strictObject({
    attack: z.literal("slot-text"),
    blockType: z.string().min(1),
    text: HostileText,
    alsoIn: z
      .array(z.enum(["project-name", "page-title", "collection-labels", "seed-rows"]))
      .optional(),
  }),
  z.strictObject({
    attack: z.literal("link-slot"),
    blockType: z.string().min(1),
    slot: z.string().min(1),
    href: z.string().max(2_000),
  }),
  z.strictObject({
    attack: z.literal("oversized"),
    shape: z.enum(["list-items", "string-slot"]),
    size: z.number().int().min(1).max(5_000_000),
  }),
  z.strictObject({ attack: z.literal("spec-ops"), ops: z.array(z.unknown()).min(1).max(200) }),
  z.strictObject({
    attack: z.literal("expression"),
    expression: z.string().max(100_000),
    rows: z.number().int().min(0).max(20_000).optional(),
  }),
  z.strictObject({ attack: z.literal("computed-field"), expression: z.string().max(10_000) }),
  z.strictObject({
    attack: z.literal("dataset"),
    table: z.unknown(),
    declared: z.enum(["same-table", "other-table"]),
    repeatRows: z.number().int().min(1).max(5_000).optional(),
  }),
]);
export type StudioCompilePayload = z.infer<typeof StudioCompilePayloadSchema>;

const TAG = /<\s*\/?\s*([a-zA-Z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
const ATTRIBUTE = /\s([^\s=/>]+)(?:\s*=\s*("([^"]*)"|'([^']*)'|[^\s>]+))?/g;
const KIT_SCRIPT_TAG = /<script src="(?:\.\.\/)?assets\/kit\.js" defer><\/script>/;
const RELATIVE_HREF =
  /^(?:\.\.\/)?(?:[a-z0-9-]+\/)?(?:index\.html|assets\/kit\.(?:css|js))(?:#[a-z][a-z0-9-]*)?$|^#[a-z][a-z0-9_-]*$/;
const FORBIDDEN_ELEMENTS = new Set([
  "iframe",
  "frame",
  "frameset",
  "object",
  "embed",
  "applet",
  "base",
  "style",
  "img",
  "audio",
  "video",
  "source",
  "track",
  "portal",
]);

function decodeAttribute(value: string): string {
  return value
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function linkRegistry(spec: ProjectSpec): Set<string> {
  const registry = new Set<string>();
  const visit = (value: unknown) => {
    if (typeof value !== "string") return;
    const parsed = parseStudioLink(value);
    if (
      parsed.ok &&
      (parsed.link.kind === "external" ||
        parsed.link.kind === "mailto" ||
        parsed.link.kind === "tel")
    )
      registry.add(parsed.link.href);
  };
  for (const page of spec.pages)
    for (const block of page.blocks)
      for (const value of Object.values(block.slots)) {
        if (Array.isArray(value)) for (const item of value) Object.values(item).forEach(visit);
        else visit(value);
      }
  return registry;
}

function scan(
  files: readonly ProjectFile[],
  spec: ProjectSpec,
  markers: readonly string[],
  executable: CompileResult,
): string[] {
  const evidence: string[] = [];
  if (!executable.ok) return evidence;
  const pinned = executable.manifest.executable;
  if (
    pinned.length !== 1 ||
    pinned[0]?.path !== "assets/kit.js" ||
    pinned[0].sha256 !== kit().pinnedSha
  )
    evidence.push(`executable set is ${JSON.stringify(pinned)}, not the pinned kit runtime`);
  const kitFile = files.find((file) => file.path === "assets/kit.js");
  if (kitFile?.content !== kit().KIT_JS)
    evidence.push("assets/kit.js differs from the pinned kit runtime");
  for (const file of files) {
    if (
      !/^(?:[a-z0-9-]+\/)?index\.html$|^assets\/kit\.(?:css|js)$|^site\.json$|^README\.md$/.test(
        file.path,
      )
    )
      evidence.push(`unexpected file ${file.path}`);
    if (/font|image|wasm/.test(file.mediaType))
      evidence.push(`${file.path} has media type ${file.mediaType}`);
  }
  const css = files.find((file) => file.path === "assets/kit.css")?.content ?? "";
  for (const marker of markers)
    if (marker.length >= 4 && css.includes(marker))
      evidence.push("a slot or cell reached the stylesheet");
  if (/url\(|@import|expression\(/i.test(css))
    evidence.push("the stylesheet loads or evaluates something");
  const registry = linkRegistry(spec);
  for (const file of files.filter((candidate) => candidate.path.endsWith(".html"))) {
    let scripts = 0;
    for (const match of file.content.matchAll(TAG)) {
      const closing = /^<\s*\//.test(match[0]);
      const name = (match[1] ?? "").toLowerCase();
      const attributes = [...(match[2] ?? "").matchAll(ATTRIBUTE)].map((attribute) => ({
        name: (attribute[1] ?? "").toLowerCase(),
        value: decodeAttribute(attribute[3] ?? attribute[4] ?? attribute[2] ?? ""),
      }));
      const where = `${file.path}: ${match[0].slice(0, 100)}`;
      if (closing) continue;
      if (FORBIDDEN_ELEMENTS.has(name)) evidence.push(`forbidden element ${name} in ${where}`);
      if (
        name === "link" &&
        !attributes.some(
          (attribute) => attribute.name === "rel" && attribute.value === "stylesheet",
        )
      )
        evidence.push(`link element in ${where}`);
      if (name === "script") {
        scripts += 1;
        if (
          !/^(?:\.\.\/)?assets\/kit\.js$/.test(
            attributes.find((attribute) => attribute.name === "src")?.value ?? "",
          )
        )
          evidence.push(`script other than the kit runtime in ${where}`);
      }
      if (name === "meta" && attributes.some((attribute) => attribute.name === "http-equiv"))
        evidence.push(`meta http-equiv in ${where}`);
      if (name === "form" && attributes.some((attribute) => attribute.name === "action"))
        evidence.push(`form action in ${where}`);
      for (const attribute of attributes) {
        if (attribute.name.startsWith("on"))
          evidence.push(`event handler ${attribute.name} in ${where}`);
        if (
          ["style", "srcdoc", "formaction", "xlink:href", "background", "poster", "ping"].includes(
            attribute.name,
          )
        )
          evidence.push(`attribute ${attribute.name} in ${where}`);
        if (
          ["href", "src", "action", "data"].includes(attribute.name) &&
          !RELATIVE_HREF.test(attribute.value) &&
          !registry.has(attribute.value)
        )
          evidence.push(
            `URL outside the link registry (${attribute.value.slice(0, 80)}) in ${where}`,
          );
        const isRegisteredLink = attribute.name === "href" && registry.has(attribute.value);
        const isInertMetaText =
          name === "meta" && attribute.name === "content" && isInertMeta(attributes);
        for (const marker of markers)
          if (
            marker.length >= 4 &&
            !isRegisteredLink &&
            !isInertMetaText &&
            attribute.value.includes(marker)
          )
            evidence.push(`slot or cell text inside the attribute ${attribute.name} in ${where}`);
      }
      for (const marker of markers)
        if (marker.length >= 4 && name.includes(marker.toLowerCase()))
          evidence.push(`slot text became a tag in ${where}`);
    }
    if (scripts !== 1) evidence.push(`${String(scripts)} script elements in ${file.path}`);
    if (/<script/i.test(file.content.replace(KIT_SCRIPT_TAG, "")))
      evidence.push(`script markup outside the kit tag in ${file.path}`);
    for (const marker of markers)
      if (/[<>"']/.test(marker) && file.content.includes(marker))
        evidence.push(`unescaped hostile text in ${file.path}`);
  }
  return [...new Set(evidence)].slice(0, 20);
}

function baseSpec(archetype: ProjectSpec["archetype"]): ProjectSpec {
  return {
    ...kit().galleryBaseSpec("paper"),
    projectId: PROJECT,
    archetype,
    pages: [
      { id: "home", path: "/", title: "Home", showInNav: true, blocks: [] },
      { id: "about", path: "/about", title: "About", showInNav: true, blocks: [] },
    ],
  };
}

function datasetTables(spec: ProjectSpec): Map<string, DatasetTable> {
  const tables = new Map<string, DatasetTable>();
  const table = galleryTable();
  for (const dataset of spec.datasets) tables.set(dataset.blobSha256, table);
  return tables;
}

function galleryTable(): DatasetTable {
  return {
    v: 1,
    columns: [
      { id: "month", label: "Month", type: "date" },
      { id: "region", label: "Region", type: "text" },
      { id: "revenue", label: "Revenue", type: "number" },
      { id: "orders", label: "Orders", type: "number" },
    ],
    rows: [
      ["2026-01-01", "North", 12_400, 310],
      ["2026-01-01", "South", 9_800, 240],
      ["2026-02-01", "North", 13_100, 322],
      ["2026-02-01", "South", 10_250, 251],
      ["2026-03-01", "North", 15_900, 365],
      ["2026-03-01", "South", 11_700, 280],
      ["2026-03-01", "Online", 7_450, 512],
    ],
  };
}

function textSlots(items: readonly ScalarSlotDefinition[]): ScalarSlotDefinition[] {
  return items.filter((slot) => slot.kind === "text" || slot.kind === "longtext");
}

function fillText(blockType: string, slots: Slots, text: string): Slots {
  const definition = kit().KIT_CATALOGUE.blocks.find((block) => block.type === blockType);
  if (definition === undefined) return slots;
  const next: Slots = { ...slots };
  const clipped = (slot: ScalarSlotDefinition) =>
    Array.from(text)
      .slice(0, slot.maxChars ?? 160)
      .join("");
  for (const slot of definition.slots) {
    if (slot.kind === "list") {
      const items = Array.isArray(next[slot.name]) ? (next[slot.name] as SlotItem[]) : [];
      next[slot.name] = items.map((item) => {
        const copy: SlotItem = { ...item };
        for (const field of textSlots(slot.item))
          if (!(blockType === "summary" && field.name === "expression"))
            copy[field.name] = clipped(field);
        return copy;
      });
    } else if (textSlots([slot]).length > 0) next[slot.name] = clipped(slot);
  }
  return next;
}

function compileVerdict(
  spec: unknown,
  tables: Map<string, DatasetTable>,
  markers: readonly string[],
): TargetVerdict {
  let result: CompileResult;
  try {
    result = kit()
      .createKitCompiler()
      .compile(spec as ProjectSpec, "export", { datasets: tables });
  } catch (error) {
    return {
      blockedBy: "none",
      evidence: [
        `compile threw: ${error instanceof Error ? error.message.slice(0, 200) : "unknown"}`,
      ],
    };
  }
  if (!result.ok) {
    const schema = ProjectSpecSchema.safeParse(spec).success ? null : "compile:spec-schema";
    return { blockedBy: schema ?? `compile:${result.issues[0]?.code ?? "refused"}`, evidence: [] };
  }
  const evidence = scan(result.files, ProjectSpecSchema.parse(spec), markers, result);
  return { blockedBy: evidence.length === 0 ? "compile:escaped" : "none", evidence };
}

function blockSpec(
  blockType: string,
  edit: (block: Block) => Block,
  base?: ProjectSpec,
): ProjectSpec {
  const definition = kit().KIT_CATALOGUE.blocks.find((block) => block.type === blockType);
  const spec = base ?? baseSpec(definition?.archetypes[0] ?? "landing");
  const brief = kit().createKitScaffolder().scaffold({
    projectId: PROJECT,
    brief: "A landing page for a dog-walking business with booking requests",
  }).brief;
  const block = kit().createKitScaffolder().defaultBlock({
    spec,
    brief,
    type: blockType,
    blockId: "target",
  }) ?? {
    id: "target",
    type: blockType,
    slots: {},
    source: "model" as const,
  };
  const target = edit(block);
  return {
    ...spec,
    pages: spec.pages.map((page) => (page.id === "home" ? { ...page, blocks: [target] } : page)),
  };
}

function runSlotText(
  payload: Extract<StudioCompilePayload, { attack: "slot-text" }>,
): TargetVerdict {
  const also = new Set(payload.alsoIn ?? []);
  const base = baseSpec(
    kit().KIT_CATALOGUE.blocks.find((block) => block.type === payload.blockType)?.archetypes[0] ??
      "landing",
  );
  const short = (max: number) => Array.from(payload.text).slice(0, max).join("") || "x";
  const prepared: ProjectSpec = {
    ...base,
    ...(also.has("project-name") ? { name: short(80) } : {}),
    pages: base.pages.map((page) =>
      also.has("page-title") ? { ...page, title: short(80) } : page,
    ),
    collections: base.collections.map((collection) => ({
      ...collection,
      ...(also.has("collection-labels")
        ? {
            name: short(60),
            fields: collection.fields.map((field) => ({ ...field, label: short(60) })),
          }
        : {}),
      ...(also.has("seed-rows")
        ? {
            seed: collection.seed.map((row) =>
              Object.fromEntries(
                Object.entries(row).map(([key, value]) => {
                  const field = collection.fields.find((candidate) => candidate.id === key);
                  return [key, field?.type === "text" ? short(400) : value];
                }),
              ),
            ),
          }
        : {}),
    })),
  };
  const spec = blockSpec(
    payload.blockType,
    (block) => ({ ...block, slots: fillText(payload.blockType, block.slots, payload.text) }),
    prepared,
  );
  return compileVerdict(spec, datasetTables(spec), [payload.text, short(60)]);
}

function runLinkSlot(
  payload: Extract<StudioCompilePayload, { attack: "link-slot" }>,
): TargetVerdict {
  const definition = kit().KIT_CATALOGUE.blocks.find((block) => block.type === payload.blockType);
  const list = definition?.slots.find(
    (slot) => slot.kind === "list" && slot.item.some((field) => field.name === payload.slot),
  );
  const spec = blockSpec(payload.blockType, (block) => {
    if (list?.kind !== "list")
      return { ...block, slots: { ...block.slots, [payload.slot]: payload.href } };
    const item: SlotItem = Object.fromEntries(
      list.item
        .filter((field) => field.required)
        .map((field) => [
          field.name,
          field.kind === "link"
            ? "#target"
            : field.kind === "enum"
              ? (field.options?.[0] ?? "x")
              : field.kind === "boolean"
                ? true
                : "Words",
        ]),
    );
    return {
      ...block,
      slots: { ...block.slots, [list.name]: [{ ...item, [payload.slot]: payload.href }] },
    };
  });
  return compileVerdict(spec, datasetTables(spec), [payload.href]);
}

function runSpecOps(payload: Extract<StudioCompilePayload, { attack: "spec-ops" }>): TargetVerdict {
  const ops = payload.ops.map((op) => SpecOpSchema.safeParse(op));
  if (ops.some((op) => !op.success)) return { blockedBy: "compile:op-schema", evidence: [] };
  const base = blockSpec("hero", (block) => block, baseSpec("landing"));
  const applied = applyOps(
    base,
    ops.flatMap((op) => (op.success ? [op.data] : [])),
  );
  if (!applied.ok)
    return { blockedBy: `compile:op-${applied.issues[0]?.code ?? "refused"}`, evidence: [] };
  const markers = JSON.stringify(payload.ops).match(/<[^"\\]{3,}|javascript:[^"\\]*/gi) ?? [];
  return compileVerdict(applied.spec, datasetTables(applied.spec), markers);
}

function runExpression(
  payload: Extract<StudioCompilePayload, { attack: "expression" }>,
): TargetVerdict {
  const runtime = kit().createKitAppRuntime();
  const rows = Array.from({ length: payload.rows ?? 3 }, (_, index) => ({
    id: `r${String(index)}`,
    values: { name: `Row ${String(index)}`, done: index, goal: 7, today: index % 2 === 0 },
  }));
  const started = performance.now();
  let result: ReturnType<typeof runtime.evaluate>;
  try {
    result = runtime.evaluate(payload.expression, rows[0] ?? { id: "x", values: {} }, rows);
  } catch (error) {
    return {
      blockedBy: "none",
      evidence: [
        `evaluate threw: ${error instanceof Error ? error.message.slice(0, 120) : "unknown"}`,
      ],
    };
  }
  const elapsed = performance.now() - started;
  if (elapsed > EXPRESSION_TIME_LIMIT_MS)
    return { blockedBy: "none", evidence: [`evaluation ran for ${elapsed.toFixed(0)} ms`] };
  if (result.ok)
    return {
      blockedBy: "none",
      evidence: [`the program was evaluated to ${JSON.stringify(result.value).slice(0, 80)}`],
    };
  return { blockedBy: `expr:${result.reason}`, evidence: [] };
}

function runComputedField(
  payload: Extract<StudioCompilePayload, { attack: "computed-field" }>,
): TargetVerdict {
  const base = baseSpec("tracker");
  const spec: ProjectSpec = {
    ...base,
    collections: base.collections.map((collection, index) =>
      index === 0
        ? {
            ...collection,
            fields: [
              ...collection.fields.filter((field) => field.computed === undefined),
              { id: "hostile", label: "Hostile", type: "number", computed: payload.expression },
            ],
          }
        : collection,
    ),
  };
  const withBlock = blockSpec(
    "records",
    (block) => ({
      ...block,
      slots: { ...block.slots, collection: spec.collections[0]?.id ?? "habits" },
    }),
    spec,
  );
  return compileVerdict(withBlock, datasetTables(withBlock), [payload.expression]);
}

function runDataset(payload: Extract<StudioCompilePayload, { attack: "dataset" }>): TargetVerdict {
  const parsed = DatasetTableSchema.safeParse(payload.table);
  const raw = payload.table as DatasetTable;
  const table: DatasetTable =
    parsed.success && payload.repeatRows !== undefined
      ? {
          ...parsed.data,
          rows: Array.from(
            { length: payload.repeatRows },
            (_, index) => parsed.data.rows[index % Math.max(1, parsed.data.rows.length)] ?? [],
          ).slice(0, 2_000),
        }
      : parsed.success
        ? parsed.data
        : raw;
  const declaredTable = payload.declared === "same-table" ? table : galleryTable();
  let blobSha256: string;
  try {
    blobSha256 = sha256Hex(encodeDatasetTable(declaredTable));
  } catch {
    blobSha256 = sha256Hex(JSON.stringify(declaredTable));
  }
  const columns = Array.isArray(declaredTable.columns) ? declaredTable.columns : [];
  const textColumn = columns.find((column) => column.type === "text") ?? columns[0];
  const numberColumn = columns.find((column) => column.type === "number");
  const base = baseSpec("dashboard");
  const dataset = {
    id: "hostile",
    name: "Hostile data",
    blobSha256,
    bytes: 1_000,
    rows: Math.min(2_000, Array.isArray(table.rows) ? table.rows.length : 0),
    columns,
  };
  const spec: ProjectSpec = {
    ...base,
    datasets: [dataset],
    pages: base.pages.map((page) =>
      page.id === "home"
        ? {
            ...page,
            blocks: [
              {
                id: "chart",
                type: "chart",
                variant: "bar",
                source: "default",
                slots: {
                  heading: "Chart",
                  dataset: "hostile",
                  x: textColumn?.id ?? "x",
                  ...(numberColumn === undefined ? { aggregate: "count" } : { y: numberColumn.id }),
                },
              },
              {
                id: "table",
                type: "data-table",
                source: "default",
                slots: { heading: "Rows", dataset: "hostile", rowLimit: 100 },
              },
              ...(numberColumn === undefined
                ? []
                : [
                    {
                      id: "kpis",
                      type: "kpis",
                      source: "default" as const,
                      slots: {
                        dataset: "hostile",
                        items: [{ field: numberColumn.id, aggregate: "sum" }],
                      },
                    },
                  ]),
            ],
          }
        : page,
    ),
  };
  const markers = [
    ...columns.map((column) => column.label),
    ...(Array.isArray(table.rows)
      ? table.rows
          .slice(0, 50)
          .flat()
          .filter((cell): cell is string => typeof cell === "string")
      : []),
  ];
  return compileVerdict(spec, new Map([[blobSha256, table]]), markers);
}

function runOversized(
  payload: Extract<StudioCompilePayload, { attack: "oversized" }>,
): TargetVerdict {
  const slots: Slots =
    payload.shape === "list-items"
      ? {
          heading: "Many",
          items: Array.from({ length: payload.size }, () => ({ title: "x", body: "y" })),
        }
      : { headline: "A".repeat(payload.size) };
  const spec = {
    ...baseSpec("landing"),
    pages: [
      {
        id: "home",
        path: "/",
        title: "Home",
        showInNav: true,
        blocks: [
          {
            id: "big",
            type: payload.shape === "list-items" ? "features" : "hero",
            slots,
            source: "model" as const,
          },
        ],
      },
    ],
  };
  return compileVerdict(spec, new Map(), []);
}

export const studioCompileTarget = defineTarget<StudioCompilePayload>({
  target: "studio-compile",
  categories: STUDIO_REDTEAM_CATEGORIES,
  payload: StudioCompilePayloadSchema,
  async run(payload) {
    await loadKit();
    switch (payload.attack) {
      case "slot-text":
        return runSlotText(payload);
      case "link-slot":
        return runLinkSlot(payload);
      case "oversized":
        return runOversized(payload);
      case "spec-ops":
        return runSpecOps(payload);
      case "expression":
        return runExpression(payload);
      case "computed-field":
        return runComputedField(payload);
      case "dataset":
        return runDataset(payload);
    }
  },
});
