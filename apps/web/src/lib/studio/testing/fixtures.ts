import {
  applyOps,
  fillCounts,
  generationMode,
  ProjectListSchema,
  ProjectViewSchema,
  summariseChecks,
  VersionViewSchema,
  type CheckResult,
  type ProjectList,
  type ProjectSpec,
  type ProjectView,
  type SpecOp,
  type StudioAllowance,
  type Version,
  type VersionStatus,
  type VersionView,
} from "@delegate/studio";
import {
  createFakeChecker,
  createFakeCompiler,
  createFakePreviewTokens,
  FAKE_CATALOGUE,
  sampleSpec,
} from "@delegate/studio/testing";

export { FAKE_CATALOGUE };

export const FIXTURE_PROJECT_ID = "11111111-1111-4111-8111-111111111111";
export const FIXTURE_WORKSPACE_ID = "33333333-3333-4333-8333-333333333333";
export const FIXTURE_USER_ID = "44444444-4444-4444-8444-444444444444";
export const FIXTURE_RUN_CREATE = "55555555-5555-4555-8555-555555555501";
export const FIXTURE_RUN_CHANGE = "55555555-5555-4555-8555-555555555502";
export const FIXTURE_RUN_ACTIVE = "55555555-5555-4555-8555-555555555503";
export const FIXTURE_V0 = "66666666-6666-4666-8666-666666666600";
export const FIXTURE_V1 = "66666666-6666-4666-8666-666666666601";
export const FIXTURE_V2 = "66666666-6666-4666-8666-666666666602";
export const FIXTURE_NOW = Date.parse("2026-11-26T12:00:00.000Z");

const tokens = createFakePreviewTokens();
const compiler = createFakeCompiler();
const checker = createFakeChecker();

function iso(offsetMinutes: number): string {
  return new Date(FIXTURE_NOW + offsetMinutes * 60_000).toISOString();
}

function must(spec: ProjectSpec, ops: readonly SpecOp[]): ProjectSpec {
  const result = applyOps(spec, ops);
  if (!result.ok) throw new Error(result.issues.map((issue) => issue.message).join("; "));
  return result.spec;
}

export function scaffoldSpec(projectId = FIXTURE_PROJECT_ID): ProjectSpec {
  return sampleSpec(projectId);
}

export function builtSpec(projectId = FIXTURE_PROJECT_ID): ProjectSpec {
  return must(scaffoldSpec(projectId), [
    {
      op: "set_slots",
      pageId: "home",
      blockId: "hero",
      source: "model",
      slots: {
        headline: "Happy dogs, walked on your schedule",
        subline: "Small-group and solo walks across Leeds, booked by request.",
        ctaLabel: "Request a walk",
      },
    },
    {
      op: "add_block",
      pageId: "home",
      index: 1,
      block: {
        id: "services",
        type: "features",
        variant: "grid",
        source: "model",
        slots: {
          heading: "What a walk includes",
          items: [
            {
              title: "Solo walks",
              body: "One dog, one walker, forty-five minutes.",
              icon: "check",
            },
            {
              title: "Group walks",
              body: "Up to four friendly dogs on a longer route.",
              icon: "clock",
            },
          ],
        },
      },
    },
    {
      op: "add_block",
      pageId: "home",
      index: 2,
      block: {
        id: "proof",
        type: "testimonials",
        variant: "cards",
        source: "default",
        sample: true,
        slots: {
          heading: "What owners say",
          items: [{ quote: "Replace this with a real quote from a customer.", name: "Sample" }],
        },
      },
    },
    {
      op: "set_requirements",
      requirements: [
        {
          id: "r-hero",
          kind: "hero",
          text: "An opening section",
          status: "met",
          pageId: "home",
          blockId: "hero",
        },
        {
          id: "r-form",
          kind: "booking",
          text: "Booking requests",
          status: "met",
          pageId: "home",
          blockId: "contact",
        },
      ],
      unsupported: [
        {
          feature: "payments",
          text: "Take card payments for walks",
          alternative: "A booking request form; you confirm and invoice by e-mail.",
        },
      ],
    },
  ]);
}

const OPEN_CHECKS: CheckResult[] = [
  {
    id: "a11y.contrast",
    tier: "static",
    status: "fail",
    title: "Text meets AA contrast",
    evidence: "Button text on the accent colour measures 3.9:1; AA needs 4.5:1.",
    measured: 3.9,
    pageId: "home",
    blockId: "hero",
    slot: "ctaLabel",
    fixable: true,
  },
  {
    id: "content.sample-labelled",
    tier: "static",
    status: "fail",
    title: "Sample content is labelled",
    evidence: "The testimonials block holds sample quotes; replace them before you ship.",
    pageId: "home",
    blockId: "proof",
    fixable: false,
  },
];

const PASSING: CheckResult[] = [
  ["compile.deterministic", "Compiles to the same bytes twice", "Two compiles, one output hash"],
  ["compile.size", "Output is within the size budget", "3 files, under 1.5 MB"],
  ["html.wellformed", "Every page is well-formed HTML", "1 page parsed without errors"],
  ["html.headings", "Headings are in order", "h1, then h2 on every page"],
  ["links.internal", "Internal links resolve", "2 of 2 links resolve"],
  ["safety.no-remote-resources", "No remote resources", "0 remote URLs in 3 files"],
].map(([id, title, evidence]): CheckResult => ({
  id: id as CheckResult["id"],
  tier: "static",
  status: "pass",
  title: title ?? "",
  evidence: evidence ?? "",
  fixable: false,
}));

const BROWSER: CheckResult[] = [
  {
    id: "browser.console-errors",
    tier: "browser",
    status: "pass",
    title: "No console errors",
    evidence: "0 errors at 390, 768 and 1280 px",
    measured: 0,
    fixable: false,
  },
];

export interface VersionInput {
  id: string;
  number: number;
  parentVersionId: string | null;
  runId: string;
  label: string;
  spec: ProjectSpec;
  status: VersionStatus;
  createdAt: string;
  results?: CheckResult[];
  browser?: boolean;
}

export function fixtureVersionView(input: VersionInput): VersionView {
  const compiled = compiler.compile(input.spec, "preview");
  if (!compiled.ok) throw new Error(compiled.issues.map((issue) => issue.message).join("; "));
  const base = checker.check({
    spec: input.spec,
    files: compiled.files,
    manifest: compiled.manifest,
    round: 0,
  });
  const results = [
    ...base.results,
    ...(input.results ?? []),
    ...(input.browser === true ? BROWSER : []),
  ];
  const summary = summariseChecks(results);
  const report = {
    ...base,
    results,
    summary,
    gate: results.some((result) => result.tier === "static" && result.status === "fail")
      ? ("fail" as const)
      : ("pass" as const),
    browser: input.browser === true ? ("reported" as const) : ("not_reported" as const),
  };
  const counts = fillCounts(input.spec);
  const version: Version = {
    id: input.id,
    projectId: input.spec.projectId,
    number: input.number,
    parentVersionId: input.parentVersionId,
    runId: input.runId,
    label: input.label,
    specHash: compiled.manifest.specHash,
    outputHash: compiled.manifest.outputHash,
    kitVersion: compiled.manifest.kitVersion,
    mode: generationMode(counts),
    status: input.status,
    blocks: counts,
    checks: summary,
    createdAt: input.createdAt,
  };
  const expiresAt = Math.floor(FIXTURE_NOW / 1000) + 15 * 60;
  const token = tokens.sign({
    v: 1,
    projectId: input.spec.projectId,
    versionId: input.id,
    workspaceId: FIXTURE_WORKSPACE_ID,
    userId: FIXTURE_USER_ID,
    expiresAt,
  });
  return VersionViewSchema.parse({
    version,
    spec: input.spec,
    manifest: compiled.manifest,
    report,
    preview: {
      projectId: input.spec.projectId,
      versionId: input.id,
      token,
      basePath: `/api/studio/preview/${token}/`,
      entry: "index.html",
      pages: compiled.manifest.pages,
      outputHash: compiled.manifest.outputHash,
      expiresAt: new Date(expiresAt * 1000).toISOString(),
    },
  });
}

export function guestAllowance(overrides: Partial<StudioAllowance> = {}): StudioAllowance {
  return {
    tier: "guest",
    projects: { used: 1, limit: 3 },
    storageFull: false,
    canPublish: false,
    githubLogin: null,
    ...overrides,
  };
}

export interface ProjectFixture {
  view: ProjectView;
  versions: Map<string, VersionView>;
}

export interface ProjectFixtureOptions {
  stage?: "scaffold" | "built" | "edited";
  activeRun?: boolean;
  versionLimit?: number;
  storageFull?: boolean;
  expired?: boolean;
  projectId?: string;
}

export function projectFixture(options: ProjectFixtureOptions = {}): ProjectFixture {
  const projectId = options.projectId ?? FIXTURE_PROJECT_ID;
  const stage = options.stage ?? "built";
  const views: VersionView[] = [
    fixtureVersionView({
      id: FIXTURE_V0,
      number: 0,
      parentVersionId: null,
      runId: FIXTURE_RUN_CREATE,
      label: "A landing page for my dog-walking business in Leeds with booking requests",
      spec: scaffoldSpec(projectId),
      status: "scaffold",
      createdAt: iso(-30),
    }),
  ];
  if (stage !== "scaffold")
    views.push(
      fixtureVersionView({
        id: FIXTURE_V1,
        number: 1,
        parentVersionId: FIXTURE_V0,
        runId: FIXTURE_RUN_CREATE,
        label: "First build from your description",
        spec: builtSpec(projectId),
        status: "partial",
        createdAt: iso(-28),
        results: [...PASSING, ...OPEN_CHECKS],
        browser: true,
      }),
    );
  if (stage === "edited") {
    const edited = must(builtSpec(projectId), [
      {
        op: "set_slots",
        pageId: "home",
        blockId: "hero",
        source: "user",
        slots: { headline: "Happy dogs, walked on your schedule in Leeds" },
      },
      { op: "set_theme", theme: { themeId: "night" } },
    ]);
    views.push(
      fixtureVersionView({
        id: FIXTURE_V2,
        number: 2,
        parentVersionId: FIXTURE_V1,
        runId: FIXTURE_RUN_CHANGE,
        label: "Direct edits: 2 changes",
        spec: edited,
        status: "checked",
        createdAt: iso(-5),
        results: PASSING,
      }),
    );
  }
  const head = views.at(-1);
  if (head === undefined) throw new Error("no versions");
  const versionLimit = options.versionLimit ?? 20;
  const view = ProjectViewSchema.parse({
    project: {
      id: projectId,
      workspaceId: FIXTURE_WORKSPACE_ID,
      name: head.spec.name,
      archetype: head.spec.archetype,
      status: options.expired === true ? "archived" : "active",
      headVersionId: head.version.id,
      activeRunId: options.activeRun === true ? FIXTURE_RUN_ACTIVE : null,
      versions: views.length,
      createdAt: iso(-30),
      updatedAt: head.version.createdAt,
      expiresAt: options.expired === true ? iso(-1) : iso(7 * 24 * 60 - 30),
    },
    head: head.version,
    versions: views.map((entry) => entry.version),
    versionLimit,
    activeRun: options.activeRun === true ? { runId: FIXTURE_RUN_ACTIVE, status: "running" } : null,
    preview: head.preview,
    publications: [],
    allowance: guestAllowance({ storageFull: options.storageFull === true }),
  });
  return { view, versions: new Map(views.map((entry) => [entry.version.id, entry])) };
}

export function projectListFixture(
  projects: ProjectView["project"][],
  allowance: Partial<StudioAllowance> = {},
): ProjectList {
  return ProjectListSchema.parse({
    projects,
    allowance: guestAllowance({ projects: { used: projects.length, limit: 3 }, ...allowance }),
  });
}
