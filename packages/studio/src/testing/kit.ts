import { type AppAction, type AppRow, type AppRuntime, type AppState, type AppValue } from "../app";
import { KitCatalogueSchema, validateSpec, type KitCatalogue } from "../catalogue";
import {
  gateOf,
  summariseChecks,
  verdictAllows,
  type CheckResult,
  type PublishFinding,
} from "../checks";
import { ARCHETYPES, type Archetype } from "../ids";
import { parseStudioLink } from "../links";
import { exportHash, outputHash, sha256Hex, specHash } from "../node";
import { type SpecOp } from "../ops";
import {
  type CompileResult,
  type ProjectCompiler,
  type PublishGate,
  type Scaffolder,
  type SpecChecker,
} from "../ports";
import {
  type Block,
  type Collection,
  type Page,
  type ProductBrief,
  type ProjectSpec,
} from "../spec";
import { type FileMediaType, type ProjectFile } from "../version";

export const FAKE_KIT_VERSION = "0.0.1";
export const FAKE_THEME_ID = "paper";

const everywhere = [...ARCHETYPES];

export const FAKE_CATALOGUE: KitCatalogue = KitCatalogueSchema.parse({
  kitVersion: FAKE_KIT_VERSION,
  fonts: ["sans", "serif"],
  icons: ["check", "clock", "star"],
  themes: [
    { id: "paper", name: "Paper", mode: "light", accents: ["ink", "moss"], minContrast: 7 },
    { id: "night", name: "Night", mode: "dark", accents: ["sand"], minContrast: 7 },
  ],
  blocks: [
    {
      type: "hero",
      family: "hero",
      title: "Hero",
      description:
        "Opening section with a headline, one supporting sentence and one call to action.",
      variants: ["centered", "split"],
      slots: [
        {
          name: "headline",
          kind: "text",
          label: "Headline",
          required: true,
          maxChars: 80,
          filledBy: "model",
        },
        {
          name: "subline",
          kind: "longtext",
          label: "Supporting sentence",
          required: false,
          maxChars: 200,
          filledBy: "model",
        },
        {
          name: "ctaLabel",
          kind: "text",
          label: "Button label",
          required: false,
          maxChars: 30,
          filledBy: "model",
          fallback: "Get in touch",
        },
        {
          name: "ctaHref",
          kind: "link",
          label: "Button target",
          required: false,
          filledBy: "code",
          fallback: "#contact",
        },
      ],
      satisfies: ["hero"],
      archetypes: everywhere,
      interactive: false,
      mayBeSample: false,
      maxPerPage: 1,
    },
    {
      type: "features",
      family: "content",
      title: "Feature list",
      description: "Three to six short items, each a title and one sentence.",
      variants: ["grid"],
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
          name: "items",
          kind: "list",
          label: "Items",
          required: true,
          minItems: 2,
          maxItems: 6,
          filledBy: "model",
          item: [
            {
              name: "title",
              kind: "text",
              label: "Title",
              required: true,
              maxChars: 50,
              filledBy: "model",
            },
            {
              name: "body",
              kind: "longtext",
              label: "Sentence",
              required: true,
              maxChars: 180,
              filledBy: "model",
            },
            {
              name: "icon",
              kind: "icon",
              label: "Icon",
              required: false,
              filledBy: "code",
              fallback: "check",
            },
          ],
        },
      ],
      satisfies: ["services", "about"],
      archetypes: everywhere,
      interactive: false,
      mayBeSample: false,
    },
    {
      type: "faq",
      family: "content",
      title: "Questions and answers",
      description: "Two to eight questions a visitor would ask, each with a short answer.",
      variants: ["list"],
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
          name: "items",
          kind: "list",
          label: "Questions",
          required: true,
          minItems: 2,
          maxItems: 8,
          filledBy: "model",
          item: [
            {
              name: "question",
              kind: "text",
              label: "Question",
              required: true,
              maxChars: 120,
              filledBy: "model",
            },
            {
              name: "answer",
              kind: "longtext",
              label: "Answer",
              required: true,
              maxChars: 400,
              filledBy: "model",
            },
          ],
        },
      ],
      satisfies: ["faq"],
      archetypes: everywhere,
      interactive: false,
      mayBeSample: false,
    },
    {
      type: "testimonials",
      family: "proof",
      title: "Testimonials",
      description:
        "Quotes from customers. Always marked as sample content until the owner replaces them.",
      variants: ["cards"],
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
          name: "items",
          kind: "list",
          label: "Quotes",
          required: true,
          minItems: 1,
          maxItems: 4,
          filledBy: "model",
          item: [
            {
              name: "quote",
              kind: "longtext",
              label: "Quote",
              required: true,
              maxChars: 240,
              filledBy: "model",
            },
            {
              name: "name",
              kind: "text",
              label: "Name",
              required: true,
              maxChars: 60,
              filledBy: "model",
            },
          ],
        },
      ],
      satisfies: ["testimonials"],
      archetypes: everywhere,
      interactive: false,
      mayBeSample: true,
    },
    {
      type: "contact-form",
      family: "form",
      title: "Contact or booking form",
      description: "A short form. In previews it sends nothing; exported sites hand off by e-mail.",
      variants: ["stacked"],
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
          name: "submitLabel",
          kind: "text",
          label: "Button label",
          required: true,
          maxChars: 30,
          filledBy: "model",
          fallback: "Send request",
        },
        {
          name: "fields",
          kind: "list",
          label: "Fields",
          required: true,
          minItems: 1,
          maxItems: 8,
          filledBy: "model",
          item: [
            {
              name: "label",
              kind: "text",
              label: "Label",
              required: true,
              maxChars: 40,
              filledBy: "model",
            },
            {
              name: "type",
              kind: "enum",
              label: "Type",
              required: true,
              options: ["text", "email", "date", "longtext"],
              filledBy: "model",
            },
          ],
        },
      ],
      satisfies: ["contact", "booking", "signup"],
      archetypes: everywhere,
      interactive: true,
      mayBeSample: false,
      maxPerPage: 1,
    },
    {
      type: "records",
      family: "app",
      title: "Records table",
      description: "A table over one collection with add and edit.",
      variants: ["table"],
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
      satisfies: ["tracker", "data-table"],
      archetypes: ["tracker", "directory", "intake", "dashboard"],
      interactive: true,
      mayBeSample: false,
    },
  ],
});

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function file(path: string, mediaType: FileMediaType, content: string): ProjectFile {
  return {
    path,
    mediaType,
    encoding: "utf8",
    content,
    sha256: sha256Hex(content),
    bytes: new TextEncoder().encode(content).byteLength,
  };
}

export const FAKE_KIT_JS = `document.documentElement.dataset.kit=${JSON.stringify(FAKE_KIT_VERSION)};\n`;
export const FAKE_KIT_CSS = "body{font-family:system-ui,sans-serif;margin:2rem;line-height:1.5}\n";

function renderBlock(block: Block): string {
  const lines = Object.entries(block.slots).map(([name, value]) =>
    Array.isArray(value)
      ? `<ul data-slot="${escapeHtml(name)}">${value
          .map(
            (item) =>
              `<li>${Object.values(item)
                .map((field) => escapeHtml(String(field)))
                .join(" · ")}</li>`,
          )
          .join("")}</ul>`
      : `<p data-slot="${escapeHtml(name)}">${escapeHtml(String(value))}</p>`,
  );
  const sample = block.sample === true ? ' data-sample="true"' : "";
  return `<section id="${escapeHtml(block.id)}" data-block="${escapeHtml(block.type)}" data-source="${block.source}"${sample}>${lines.join("")}</section>`;
}

function seedRows(collection: Collection): AppRow[] {
  return collection.seed.map((values, index) => ({
    id: `${collection.id}-${String(index + 1)}`,
    values: Object.fromEntries(
      Object.entries(values).map(([field, value]): [string, AppValue] => [field, value]),
    ),
  }));
}

export function createFakeAppRuntime(): AppRuntime {
  const rowsOf = (state: AppState, action: AppAction) => state[action.collectionId] ?? [];
  return {
    stepBudget: 1_000,
    initial: (collections) =>
      Object.fromEntries(collections.map((collection) => [collection.id, seedRows(collection)])),
    reduce(state, action) {
      const rows = rowsOf(state, action);
      if (action.type === "add")
        return {
          ...state,
          [action.collectionId]: [...rows, { id: action.rowId, values: action.values }],
        };
      if (action.type === "remove")
        return {
          ...state,
          [action.collectionId]: rows.filter((row) => row.id !== action.rowId),
        };
      return {
        ...state,
        [action.collectionId]: rows.map((row) =>
          row.id === action.rowId ? { ...row, values: { ...row.values, ...action.values } } : row,
        ),
      };
    },
    evaluate(expression, row, rows) {
      if (expression === "count()") return { ok: true, value: rows.length };
      const field = /^[a-z][A-Za-z0-9]*$/.exec(expression)?.[0];
      if (field === undefined) return { ok: false, reason: "syntax" };
      const value = row.values[field];
      return value === undefined ? { ok: false, reason: "reference" } : { ok: true, value };
    },
  };
}

function fakeDescription(spec: ProjectSpec, page: Page): string | null {
  const own = page.description ?? spec.description;
  if (own !== undefined && own.trim() !== "") return own.trim();
  for (const block of page.blocks)
    for (const slot of ["subline", "intro", "body", "text"]) {
      const value = block.slots[slot];
      if (typeof value === "string" && value.trim() !== "") return value.trim();
    }
  return null;
}

function fakeSeoHead(spec: ProjectSpec, page: Page): string[] {
  const description = fakeDescription(spec, page);
  return [
    ...(description === null
      ? []
      : [`<meta name="description" content="${escapeHtml(description)}">`]),
    `<meta property="og:title" content="${escapeHtml(page.title)} · ${escapeHtml(spec.name)}">`,
  ];
}

export function createFakeCompiler(
  catalogue: KitCatalogue = FAKE_CATALOGUE,
  options: { kitVersion?: string } = {},
): ProjectCompiler {
  const kitVersion = options.kitVersion ?? catalogue.kitVersion;
  const kitJs = `document.documentElement.dataset.kit=${JSON.stringify(kitVersion)};\n`;
  return {
    kitVersion,
    catalogue: () => catalogue,
    appRuntime: () => createFakeAppRuntime(),
    compile(spec, target, assets): CompileResult {
      const issues = validateSpec(spec, catalogue);
      if (issues.length > 0) return { ok: false, issues };
      const absent = spec.datasets.filter(
        (dataset) => assets?.datasets.has(dataset.blobSha256) !== true,
      );
      if (absent.length > 0)
        return {
          ok: false,
          issues: absent.map((dataset) => ({
            code: "dataset_missing" as const,
            message: `The rows of dataset "${dataset.id}" were not supplied to the compiler`,
          })),
        };
      const datasetLines = spec.datasets.map((dataset) => {
        const table = assets?.datasets.get(dataset.blobSha256);
        return `<p data-dataset="${escapeHtml(dataset.id)}">${String(table?.rows.length ?? 0)} rows, ${String(table?.columns.length ?? 0)} columns</p>`;
      });
      const pages = spec.pages.map((page) => ({
        page,
        file: page.path === "/" ? "index.html" : `${page.path.slice(1)}/index.html`,
      }));
      const files = [
        ...pages.map(({ page, file: path }) => {
          const depth = path.split("/").length - 1;
          const up = "../".repeat(depth);
          return file(
            path,
            "text/html; charset=utf-8",
            [
              "<!doctype html>",
              `<html lang="${escapeHtml(spec.language)}"><head><meta charset="utf-8">`,
              `<title>${escapeHtml(page.title)} · ${escapeHtml(spec.name)}</title>`,
              ...fakeSeoHead(spec, page),
              `<link rel="stylesheet" href="${up}assets/kit.css"></head>`,
              `<body data-theme="${escapeHtml(spec.theme.themeId)}"><main>`,
              ...page.blocks.map(renderBlock),
              ...datasetLines,
              `</main><script src="${up}assets/kit.js"></script></body></html>`,
              "",
            ].join("\n"),
          );
        }),
        file("assets/kit.css", "text/css; charset=utf-8", FAKE_KIT_CSS),
        file("assets/kit.js", "text/javascript; charset=utf-8", kitJs),
        ...(target === "export"
          ? [
              file(
                "site.json",
                "application/json; charset=utf-8",
                `${JSON.stringify(spec, null, 2)}\n`,
              ),
            ]
          : []),
      ];
      const entries = files.map(({ path, mediaType, sha256, bytes }) => ({
        path,
        mediaType,
        sha256,
        bytes,
      }));
      return {
        ok: true,
        files,
        manifest: {
          projectId: spec.projectId,
          kitVersion,
          specHash: specHash(spec),
          outputHash: outputHash(entries),
          exportHash: target === "export" ? exportHash(entries) : null,
          target,
          files: entries,
          pages: pages.map(({ page, file: path }) => ({
            pageId: page.id,
            path: page.path,
            file: path,
            title: page.title,
          })),
          executable: entries
            .filter((entry) => entry.mediaType === "text/javascript; charset=utf-8")
            .map(({ path, sha256 }) => ({ path, sha256 })),
          totalBytes: entries.reduce((sum, entry) => sum + entry.bytes, 0),
        },
      };
    },
  };
}

const ARCHETYPE_KEYWORDS: readonly (readonly [Archetype, RegExp])[] = [
  ["dashboard", /\b(dashboard|csv|chart|metrics)\b/i],
  ["tracker", /\b(tracker|habit|log|kanban|to-?do)\b/i],
  ["docs", /\b(docs|documentation|api reference|guide)\b/i],
  ["portfolio", /\b(portfolio|blog|resume|cv)\b/i],
  ["directory", /\b(directory|catalogue|catalog|listing)\b/i],
  ["intake", /\b(intake|application form|survey|questionnaire)\b/i],
  ["business", /\b(business|shop|studio|agency|restaurant|clinic|salon)\b/i],
];

function projectName(brief: string): string {
  const words = brief.replace(/\s+/g, " ").trim().split(" ").slice(0, 6).join(" ");
  return words.length > 60 ? `${words.slice(0, 59)}…` : words;
}

export function createFakeScaffolder(catalogue: KitCatalogue = FAKE_CATALOGUE): Scaffolder {
  const detectArchetype = (brief: string): Archetype =>
    ARCHETYPE_KEYWORDS.find(([, pattern]) => pattern.test(brief))?.[0] ?? "landing";
  return {
    detectArchetype,
    scaffold(input) {
      const archetype = input.archetype ?? detectArchetype(input.brief);
      const wantsForm = /\b(book|booking|contact|request|sign ?up)\b/i.test(input.brief);
      const name = projectName(input.brief);
      const brief: ProductBrief = {
        name,
        archetype,
        language: "en",
        audience: "",
        purpose: input.brief.slice(0, 300),
        tone: "plain",
        requirements: [
          { id: "r-hero", kind: "hero", text: "An opening section", status: "planned" },
          ...(wantsForm
            ? [
                {
                  id: "r-form",
                  kind: "booking" as const,
                  text: "A way to send a request",
                  status: "planned" as const,
                },
              ]
            : []),
        ],
        unsupported: [],
        fit: "supported",
        source: "default",
      };
      const ops: SpecOp[] = [
        { op: "set_meta", name, archetype, language: "en" },
        { op: "set_theme", theme: { themeId: FAKE_THEME_ID } },
        { op: "add_page", page: { id: "home", path: "/", title: "Home", showInNav: true } },
        {
          op: "add_block",
          pageId: "home",
          block: {
            id: "hero",
            type: "hero",
            variant: "centered",
            slots: { headline: name, ctaLabel: "Get in touch", ctaHref: "#contact" },
            source: "default",
          },
        },
        ...(wantsForm
          ? [
              {
                op: "add_block" as const,
                pageId: "home",
                block: {
                  id: "contact",
                  type: "contact-form",
                  variant: "stacked",
                  slots: {
                    heading: "Send a request",
                    submitLabel: "Send request",
                    fields: [
                      { label: "Name", type: "text" },
                      { label: "E-mail", type: "email" },
                    ],
                  },
                  source: "default" as const,
                },
              },
            ]
          : []),
        { op: "set_requirements", requirements: brief.requirements, unsupported: [] },
      ];
      return { brief, ops };
    },
    defaultBlock({ type, blockId, brief }) {
      const definition = catalogue.blocks.find((block) => block.type === type);
      if (definition === undefined) return null;
      const slots: Block["slots"] = {};
      for (const slot of definition.slots) {
        if (slot.kind === "list") {
          slots[slot.name] = Array.from({ length: Math.max(1, slot.minItems) }, () =>
            Object.fromEntries(
              slot.item
                .filter((field) => field.required)
                .map((field) => [
                  field.name,
                  field.fallback ??
                    (field.kind === "enum" ? (field.options?.[0] ?? "") : brief.name),
                ]),
            ),
          );
          continue;
        }
        if (slot.fallback !== undefined) slots[slot.name] = slot.fallback;
        else if (slot.required) slots[slot.name] = brief.name;
      }
      return {
        id: blockId,
        type,
        ...(definition.variants[0] === undefined ? {} : { variant: definition.variants[0] }),
        slots,
        source: "default",
        ...(definition.mayBeSample ? { sample: true } : {}),
      };
    },
  };
}

export function createFakeChecker(catalogue: KitCatalogue = FAKE_CATALOGUE): SpecChecker {
  return {
    checkerVersion: 1,
    check({ spec, manifest, round }) {
      const issues = validateSpec(spec, catalogue);
      const unmet = spec.requirements.filter((requirement) => requirement.status === "unmet");
      const unlabelled = spec.pages.flatMap((page) =>
        page.blocks
          .filter(
            (block) =>
              catalogue.blocks.find((definition) => definition.type === block.type)?.mayBeSample ===
                true &&
              block.source !== "user" &&
              block.sample !== true,
          )
          .map((block) => ({ pageId: page.id, blockId: block.id })),
      );
      const results: CheckResult[] = [
        {
          id: "spec.valid",
          tier: "static",
          status: issues.length === 0 ? "pass" : "fail",
          title: "The project description is valid",
          evidence:
            issues.length === 0
              ? "No issues"
              : issues
                  .map((issue) => issue.message)
                  .join("; ")
                  .slice(0, 400),
          measured: issues.length,
          fixable: issues.length > 0,
        },
        {
          id: "requirements.covered",
          tier: "static",
          status: unmet.length === 0 ? "pass" : "fail",
          title: "Everything asked for is on a page",
          evidence:
            unmet.length === 0
              ? `${String(spec.requirements.length)} of ${String(spec.requirements.length)} covered`
              : `Not covered: ${unmet.map((requirement) => requirement.text).join("; ")}`.slice(
                  0,
                  400,
                ),
          measured: spec.requirements.length - unmet.length,
          fixable: unmet.length > 0,
        },
        ...unlabelled.map((ref): CheckResult => ({
          id: "content.sample-labelled",
          tier: "static",
          status: "fail",
          title: "Sample content is labelled",
          evidence: "Customer quotes written by a model must be marked as sample content",
          ...ref,
          fixable: true,
        })),
        {
          id: "safety.executable-set",
          tier: "static",
          status: manifest.executable.length === 1 ? "pass" : "fail",
          title: "Only the kit runtime can execute",
          evidence: manifest.executable
            .map((entry) => `${entry.path} ${entry.sha256.slice(0, 12)}`)
            .join(", "),
          measured: manifest.executable.length,
          fixable: false,
        },
      ];
      return {
        specHash: manifest.specHash,
        outputHash: manifest.outputHash,
        checkerVersion: 1,
        round,
        results,
        summary: summariseChecks(results),
        gate: gateOf(results),
        browser: "not_reported",
      };
    },
    withBrowserProbe(report, probe) {
      if (probe.outputHash !== report.outputHash) return report;
      const results: CheckResult[] = [
        ...report.results.filter((result) => result.tier === "static"),
        {
          id: "browser.console-errors",
          tier: "browser",
          status: probe.consoleErrors === 0 ? "pass" : "warn",
          title: "No console errors in your browser",
          evidence: `${String(probe.consoleErrors)} console errors at ${String(probe.width)} px`,
          measured: probe.consoleErrors,
          fixable: false,
        },
      ];
      return { ...report, results, summary: summariseChecks(results), browser: "reported" };
    },
  };
}

const CREDENTIAL_LABEL =
  /\b(pass ?word|passcode|pin code|card number|cvv|cvc|seed phrase|one[- ]time code)\b/i;

export function createFakePublishGate(): PublishGate {
  return {
    gateVersion: 1,
    evaluate({ spec, manifest, report, modelFlags }) {
      const findings: PublishFinding[] = [];
      const hosts = new Set<string>();
      if (report.gate === "fail")
        findings.push({
          rule: "static-checks-failed",
          severity: "block",
          detail: "The version has failing checks",
          source: "code",
        });
      for (const page of spec.pages)
        for (const block of page.blocks)
          for (const value of Object.values(block.slots)) {
            const texts = Array.isArray(value)
              ? value.flatMap((item) => Object.values(item).map(String))
              : [String(value)];
            for (const text of texts) {
              if (CREDENTIAL_LABEL.test(text))
                findings.push({
                  rule: "credential-field",
                  severity: "block",
                  detail: "A field or text asks for a password, card number or one-time code",
                  pageId: page.id,
                  blockId: block.id,
                  source: "code",
                });
              const link = parseStudioLink(text);
              if (link.ok && link.link.kind === "external") hosts.add(link.link.host);
            }
          }
      for (const flag of modelFlags ?? [])
        findings.push({
          rule: "model-flag",
          severity: "warn",
          detail: flag.slice(0, 300),
          source: "model",
        });
      return {
        specHash: manifest.specHash,
        outputHash: manifest.outputHash,
        gateVersion: 1,
        allowed: verdictAllows(findings),
        findings,
        outboundHosts: [...hosts].sort(),
      };
    },
  };
}
