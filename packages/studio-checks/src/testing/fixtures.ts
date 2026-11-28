import {
  applyOps,
  KitCatalogueSchema,
  type AppRuntime,
  type DatasetTable,
  type DatasetTables,
  type KitCatalogue,
  type ProjectFile,
  type ProjectManifest,
  type ProjectSpec,
  type SpecOp,
  type VerificationReport,
} from "@delegate/studio";
import { outputHash, sha256Hex, specHash } from "@delegate/studio/node";
import {
  createFakeAppRuntime,
  createFakeCompiler,
  FAKE_CATALOGUE,
  sampleSpec,
} from "@delegate/studio/testing";

import { createSpecChecker } from "../checker/checker";
import { createPublishGate } from "../gate/gate";

export const TEST_CATALOGUE: KitCatalogue = KitCatalogueSchema.parse({
  ...FAKE_CATALOGUE,
  blocks: [
    ...FAKE_CATALOGUE.blocks.map((block) =>
      block.type === "records"
        ? {
            ...block,
            scenarios: [
              {
                id: "add",
                title: "Added a row",
                when: ["add_row"],
                then: ["row_count_plus_one", "required_fields_kept"],
              },
              {
                id: "edit",
                title: "Edited the first row",
                when: ["update_first_row"],
                then: ["row_count_same", "computed_fields_defined"],
              },
              {
                id: "remove",
                title: "Removed the first row",
                when: ["remove_first_row"],
                then: ["row_count_minus_one"],
              },
            ],
          }
        : block,
    ),
    {
      type: "chart",
      family: "data",
      title: "Chart",
      description: "A chart over one uploaded dataset.",
      variants: ["bar"],
      slots: [
        {
          name: "heading",
          kind: "text",
          label: "Heading",
          required: true,
          maxChars: 60,
          filledBy: "model",
        },
        {
          name: "dataset",
          kind: "dataset-ref",
          label: "Dataset",
          required: true,
          filledBy: "code",
        },
        { name: "x", kind: "field-ref", label: "Across", required: true, filledBy: "code" },
        { name: "y", kind: "field-ref", label: "Up", required: true, filledBy: "code" },
      ],
      satisfies: ["chart"],
      archetypes: ["dashboard"],
      interactive: false,
      mayBeSample: false,
    },
    {
      type: "kanban",
      family: "app",
      title: "Board",
      description: "Cards in columns over one collection.",
      variants: ["columns"],
      slots: [
        {
          name: "heading",
          kind: "text",
          label: "Heading",
          required: true,
          maxChars: 60,
          filledBy: "model",
        },
        {
          name: "collection",
          kind: "collection-ref",
          label: "Collection",
          required: true,
          filledBy: "code",
        },
      ],
      satisfies: ["board"],
      archetypes: ["tracker"],
      interactive: true,
      mayBeSample: false,
    },
  ],
});

export const TRACKER_PROJECT_ID = "33333333-3333-4333-8333-333333333333";

export function build(base: ProjectSpec, ops: readonly SpecOp[]): ProjectSpec {
  const result = applyOps(base, [...ops]);
  if (!result.ok) throw new Error(`fixture ops rejected: ${result.issues[0]?.message ?? ""}`);
  return result.spec;
}

export function trackerSpec(): ProjectSpec {
  const base = sampleSpec(TRACKER_PROJECT_ID);
  return build(base, [
    { op: "set_meta", name: "Habit tracker", archetype: "tracker", language: "en" },
    { op: "remove_block", pageId: "home", blockId: "contact" },
    {
      op: "set_slots",
      pageId: "home",
      blockId: "hero",
      slots: { headline: "Habit tracker", ctaLabel: "See your habits", ctaHref: "#habits" },
      source: "default",
    },
    {
      op: "set_collection",
      collection: {
        id: "habits",
        name: "Habits",
        fields: [
          { id: "name", label: "Habit", type: "text", required: true },
          { id: "done", label: "Done today", type: "boolean" },
          { id: "streak", label: "Streak", type: "number", computed: "count()" },
        ],
        seed: [
          { name: "Walk the dog", done: true },
          { name: "Read", done: false },
          { name: "Stretch", done: false },
        ],
      },
    },
    {
      op: "add_block",
      pageId: "home",
      block: {
        id: "habits",
        type: "records",
        variant: "table",
        slots: { heading: "Your habits", collection: "habits" },
        source: "default",
      },
    },
    {
      op: "set_requirements",
      requirements: [
        { id: "r-hero", kind: "hero", text: "An opening section", status: "planned" },
        { id: "r-track", kind: "tracker", text: "A way to track daily habits", status: "planned" },
      ],
      unsupported: [],
    },
  ]);
}

export interface Compiled {
  spec: ProjectSpec;
  files: ProjectFile[];
  manifest: ProjectManifest;
  datasets?: DatasetTables;
}

export function compile(
  spec: ProjectSpec,
  options: {
    catalogue?: KitCatalogue;
    datasets?: DatasetTables;
    target?: "preview" | "export";
  } = {},
): Compiled {
  const compiler = createFakeCompiler(options.catalogue ?? TEST_CATALOGUE);
  const result = compiler.compile(spec, options.target ?? "preview", {
    datasets: options.datasets ?? new Map(),
  });
  if (!result.ok) throw new Error(`fixture does not compile: ${result.issues[0]?.message ?? ""}`);
  return {
    spec,
    files: result.files,
    manifest: result.manifest,
    ...(options.datasets === undefined ? {} : { datasets: options.datasets }),
  };
}

export function rehash(compiled: Compiled, files: ProjectFile[]): Compiled {
  const entries = files.map(({ path, mediaType, sha256, bytes }) => ({
    path,
    mediaType,
    sha256,
    bytes,
  }));
  return {
    ...compiled,
    files,
    manifest: {
      ...compiled.manifest,
      specHash: specHash(compiled.spec),
      files: entries,
      outputHash: outputHash(entries),
      executable: compiled.manifest.executable.map((entry) => {
        const file = files.find((candidate) => candidate.path === entry.path);
        return file === undefined ? entry : { path: entry.path, sha256: file.sha256 };
      }),
      totalBytes: entries.reduce((sum, entry) => sum + entry.bytes, 0),
    },
  };
}

export function textFile(
  path: string,
  mediaType: ProjectFile["mediaType"],
  content: string,
): ProjectFile {
  return {
    path,
    mediaType,
    encoding: "utf8",
    content,
    sha256: sha256Hex(content),
    bytes: new TextEncoder().encode(content).byteLength,
  };
}

export function editFile(
  compiled: Compiled,
  path: string,
  edit: (content: string) => string,
): Compiled {
  const files = compiled.files.map((file) =>
    file.path === path ? textFile(file.path, file.mediaType, edit(file.content)) : file,
  );
  return rehash(compiled, files);
}

export function editHome(compiled: Compiled, edit: (html: string) => string): Compiled {
  return editFile(compiled, "index.html", edit);
}

export function injectIntoMain(compiled: Compiled, html: string, file = "index.html"): Compiled {
  return editFile(compiled, file, (content) => content.replace("</main>", `${html}</main>`));
}

export function addFile(compiled: Compiled, file: ProjectFile): Compiled {
  return rehash(compiled, [...compiled.files, file]);
}

export function runtime(): AppRuntime {
  return createFakeAppRuntime();
}

export function check(
  compiled: Compiled,
  options: { catalogue?: KitCatalogue; runtime?: AppRuntime | null } = {},
): VerificationReport {
  const checker = createSpecChecker(
    options.catalogue ?? TEST_CATALOGUE,
    options.runtime === undefined ? createFakeAppRuntime() : options.runtime,
  );
  return checker.check({
    spec: compiled.spec,
    files: compiled.files,
    manifest: compiled.manifest,
    ...(compiled.datasets === undefined ? {} : { datasets: compiled.datasets }),
    round: 0,
  });
}

export function gate(
  compiled: Compiled,
  report: VerificationReport = check(compiled),
  modelFlags?: readonly string[],
) {
  return createPublishGate().evaluate({
    spec: compiled.spec,
    files: compiled.files,
    manifest: compiled.manifest,
    report,
    ...(modelFlags === undefined ? {} : { modelFlags }),
  });
}

export function datasetTable(
  columns: { id: string; label: string; type: "text" | "number" | "date" | "boolean" }[],
  rows: (string | number | boolean | null)[][],
): DatasetTable {
  return { v: 1, columns, rows };
}

export function renderTable(table: DatasetTable, id = "data"): string {
  const head = table.columns
    .map((column) => `<th scope="col">${escape(column.label)}</th>`)
    .join("");
  const body = table.rows
    .map(
      (row) =>
        `<tr>${row.map((cell) => `<td>${escape(cell === null ? "" : String(cell))}</td>`).join("")}</tr>`,
    )
    .join("");
  return `<section id="${id}" data-block="table" data-source="user"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></section>`;
}

function escape(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
