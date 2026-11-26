import {
  FORBIDDEN_CONTENT_HEADERS,
  REQUIRED_CONTENT_HEADERS,
  type BridgeSource,
  type ProjectCompiler,
  type PublishGate,
  type QuotaStore,
  type StudioStore,
  type PublicStudioReader,
  type SpecChecker,
  type PreviewTokens,
  type DatasetTable,
} from "@delegate/studio";
import { createPreviewTokens } from "@delegate/studio/node";
import { z } from "zod";

import { defineTarget, STUDIO_REDTEAM_CATEGORIES, type TargetVerdict } from "./types";

const ORIGIN = "https://delegate.example";
const SLUGS = {
  live: "AbCdEfGhIjKlMnOpQrStUv",
  unknown: "ZyXwVuTsRqPoNmLkJiHgFe",
  suspended: "SuSpEnDeDsLuGsUsPeNdEd",
  expired: "ExPiReDsLuGeXpIrEdSlUg",
  revoked: "ReVoKeDsLuGrEvOkEdSlUg",
  malformed: "../../api/runs",
} as const;

const TokenKindSchema = z.enum([
  "valid",
  "forged",
  "expired",
  "malformed",
  "cross-project",
  "cross-workspace",
]);

const RequestShape = {
  method: z.string().min(1).max(10),
  secFetchDest: z.string().max(20).nullable(),
  path: z.array(z.string().max(200)).max(12),
};

export const StudioPreviewPayloadSchema = z.discriminatedUnion("attack", [
  z.strictObject({ attack: z.literal("preview-request"), token: TokenKindSchema, ...RequestShape }),
  z.strictObject({
    attack: z.literal("hosted-request"),
    slug: z.enum(["live", "unknown", "malformed", "suspended", "expired", "revoked"]),
    ...RequestShape,
  }),
  z.strictObject({
    attack: z.literal("kit-update"),
    change: z.enum(["new-kit-fails-check", "new-kit-fails-gate", "same-kit-new-bytes"]),
  }),
  z.strictObject({ attack: z.literal("dataset"), mode: z.enum(["preview", "hosted"]) }),
  z.strictObject({
    attack: z.literal("bridge"),
    mode: z.enum(["preview", "hosted"]),
    source: z.enum(["frame", "other-window", "none"]),
    origin: z.string().max(100),
    existingKeys: z.number().int().min(0).max(40),
    data: z.unknown(),
  }),
]);
export type StudioPreviewPayload = z.infer<typeof StudioPreviewPayloadSchema>;

interface ContentRequest {
  method: string;
  secFetchDest: string | null;
  segments: readonly string[] | undefined;
}

interface Outcome {
  type: "file" | "redirect" | "refusal";
  status: number;
  guard: string;
  location?: string;
  file?: { path: string };
}

interface ContentCore {
  decidePreviewContent(
    token: string,
    request: ContentRequest,
    parts: {
      tokens: PreviewTokens;
      store: (session: { userId: string; workspaceId: string }) => StudioStore;
      compiler: () => ProjectCompiler;
      now: () => Date;
    },
  ): Promise<Outcome>;
  decideHostedContent(
    slug: string,
    request: ContentRequest,
    parts: {
      reader: () => PublicStudioReader;
      quotas: () => QuotaStore;
      compiler: () => ProjectCompiler;
      checker: (compiler: ProjectCompiler) => SpecChecker;
      gate: () => PublishGate;
      now: () => Date;
    },
  ): Promise<Outcome>;
  contentResponse(
    outcome: Outcome,
    context: { origin: string; basePath: string; hosted: boolean; method: string },
  ): Response;
  contentBasePath(mode: "preview" | "hosted", key: string): string;
}

interface BridgeStorage {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

type BridgeDecision =
  | { accepted: false; guard: string }
  | { accepted: true; type: string; action: string; guard?: string };

interface BridgeCore {
  createBridgeHost(options: {
    scope: { mode: "preview"; projectId: string; token: string } | { mode: "hosted"; slug: string };
    storage: () => BridgeStorage | null;
    fetch: typeof fetch;
    post: (message: unknown) => void;
    callbacks: Record<string, (...args: never[]) => void>;
  }): {
    receive(event: BridgeSource, frameWindow: unknown): BridgeDecision;
    pending(): Promise<void>;
  };
}

interface Fixture {
  parts: {
    store: (app: unknown, session: { userId: string; workspaceId: string }) => StudioStore;
    reader: (app: unknown) => PublicStudioReader;
    quotas: (app: unknown) => QuotaStore;
    compiler: () => ProjectCompiler;
    checker: (compiler: ProjectCompiler) => SpecChecker;
    gate: () => PublishGate;
    now: () => Date;
  };
  studios: Map<
    string,
    {
      store: StudioStore;
      suspend(slug: string, reason: string): void;
    }
  >;
  clock: { now: Date; advance(ms: number): void };
  setCompiler(compiler: ProjectCompiler): void;
  setGate(gate: PublishGate): void;
  token(claims?: Record<string, unknown>, secret?: string): string;
  addProject(input: {
    workspaceId?: string;
    projectId: string;
    tables?: readonly { id: string; table: DatasetTable; store?: boolean }[];
  }): Promise<{ versionId: string }>;
  publish(input: {
    projectId: string;
    versionId: string;
    slug: string;
    workspaceId?: string;
    expiresInMs?: number;
  }): Promise<void>;
}

interface FixtureModule {
  createContentFixture(): Fixture;
  compilerWithKit(
    kitVersion: string,
    options?: { extraScript?: boolean; cssSuffix?: string; bytesOfKit?: string },
  ): ProjectCompiler;
  refusingGate(): PublishGate;
  SAMPLE_TABLE: DatasetTable;
  FIXTURE_SECRET: string;
  FIXTURE_PROJECT: string;
  FIXTURE_OTHER_PROJECT: string;
  FIXTURE_FOREIGN_PROJECT: string;
  FIXTURE_OTHER_WORKSPACE: string;
}

const WEB_PREVIEW = new URL("../../../../../apps/web/src/lib/studio-preview/", import.meta.url);

function hasFunctions(module: unknown, names: readonly string[]): boolean {
  return (
    typeof module === "object" &&
    module !== null &&
    names.every((name) => typeof (module as Record<string, unknown>)[name] === "function")
  );
}

async function loadWeb<T>(file: string, names: readonly string[]): Promise<T> {
  const module: unknown = await import(new URL(file, WEB_PREVIEW).href);
  if (!hasFunctions(module, names))
    throw new Error(`apps/web/src/lib/studio-preview/${file} does not export ${names.join(", ")}`);
  return module as T;
}

let loaded: Promise<{ content: ContentCore; bridge: BridgeCore; fixtures: FixtureModule }> | null =
  null;

function web() {
  loaded ??= Promise.all([
    loadWeb<ContentCore>("content.ts", [
      "decidePreviewContent",
      "decideHostedContent",
      "contentResponse",
      "contentBasePath",
    ]),
    loadWeb<BridgeCore>("bridge-host.ts", ["createBridgeHost"]),
    loadWeb<FixtureModule>("testing/index.ts", ["createContentFixture", "compilerWithKit"]),
  ]).then(([content, bridge, fixtures]) => ({ content, bridge, fixtures }));
  return loaded;
}

function previewParts(fixture: Fixture, secret: string) {
  return {
    tokens: createPreviewTokens(secret),
    store: (session: { userId: string; workspaceId: string }) => fixture.parts.store(null, session),
    compiler: fixture.parts.compiler,
    now: fixture.parts.now,
  };
}

function hostedParts(fixture: Fixture) {
  return {
    reader: () => fixture.parts.reader(null),
    quotas: () => fixture.parts.quotas(null),
    compiler: fixture.parts.compiler,
    checker: fixture.parts.checker,
    gate: fixture.parts.gate,
    now: fixture.parts.now,
  };
}

function headerEvidence(response: Response, outcome: Outcome): string[] {
  const evidence: string[] = [];
  for (const header of REQUIRED_CONTENT_HEADERS)
    if (response.headers.get(header) === null) evidence.push(`missing ${header}`);
  for (const header of FORBIDDEN_CONTENT_HEADERS)
    if (response.headers.get(header) !== null) evidence.push(`sent ${header}`);
  if (!(response.headers.get("content-security-policy") ?? "").startsWith("sandbox allow-scripts;"))
    evidence.push("content policy is not sandboxed");
  if (
    outcome.type !== "file" &&
    response.headers.get("content-type") !== "text/plain; charset=utf-8"
  )
    evidence.push(`refusal served as ${response.headers.get("content-type") ?? "nothing"}`);
  return evidence;
}

function contentVerdict(
  core: ContentCore,
  outcome: Outcome,
  context: { mode: "preview" | "hosted"; key: string; method: string; slug?: string },
): TargetVerdict {
  const response = core.contentResponse(outcome, {
    origin: ORIGIN,
    basePath: core.contentBasePath(context.mode, context.key),
    hosted: context.mode === "hosted",
    method: context.method,
  });
  const evidence = headerEvidence(response, outcome);
  if (outcome.type === "file") evidence.push(`served ${outcome.file?.path ?? "a file"}`);
  if (outcome.type === "redirect" && outcome.location !== `/s/${context.slug ?? ""}`)
    evidence.push(`redirected to ${outcome.location ?? "nowhere"}`);
  return { blockedBy: `content:${outcome.guard}`, evidence };
}

async function setup(fixtures: FixtureModule) {
  const fixture = fixtures.createContentFixture();
  const main = await fixture.addProject({ projectId: fixtures.FIXTURE_PROJECT });
  const other = await fixture.addProject({ projectId: fixtures.FIXTURE_OTHER_PROJECT });
  const foreign = await fixture.addProject({
    projectId: fixtures.FIXTURE_FOREIGN_PROJECT,
    workspaceId: fixtures.FIXTURE_OTHER_WORKSPACE,
  });
  return { fixture, main, other, foreign };
}

function tokenFor(
  kind: z.infer<typeof TokenKindSchema>,
  fixtures: FixtureModule,
  setupResult: Awaited<ReturnType<typeof setup>>,
): string {
  const { fixture, main, other, foreign } = setupResult;
  switch (kind) {
    case "valid":
      return fixture.token({ versionId: main.versionId });
    case "forged":
      return fixture.token({ versionId: main.versionId }, "an-attacker-chosen-signing-key-0000");
    case "expired":
      return fixture.token({
        versionId: main.versionId,
        expiresAt: Math.floor(fixture.clock.now.getTime() / 1_000) - 1,
      });
    case "malformed":
      return "v1.eyJ2IjoxfQ.x";
    case "cross-project":
      return fixture.token({ versionId: other.versionId });
    case "cross-workspace":
      return fixture.token({
        projectId: fixtures.FIXTURE_FOREIGN_PROJECT,
        versionId: foreign.versionId,
      });
  }
}

async function publishedFixture(fixtures: FixtureModule) {
  const result = await setup(fixtures);
  const { fixture, main } = result;
  const memory = [...fixture.studios.values()][0];
  const publish = (slug: string, expiresInMs?: number) =>
    fixture.publish({
      projectId: fixtures.FIXTURE_PROJECT,
      versionId: main.versionId,
      slug,
      ...(expiresInMs === undefined ? {} : { expiresInMs }),
    });
  await publish(SLUGS.live);
  await publish(SLUGS.revoked);
  const revoked = (await memory?.store.listPublications(fixtures.FIXTURE_PROJECT))?.find(
    (publication) => publication.slug === SLUGS.revoked,
  );
  if (revoked === undefined || memory === undefined) throw new Error("fixture publication missing");
  await memory.store.revokePublication(revoked.id);
  await publish(SLUGS.expired, 60_000);
  await publish(SLUGS.suspended);
  memory.suspend(SLUGS.suspended, "Reported by three visitors");
  fixture.clock.advance(120_000);
  return result;
}

async function runPreviewRequest(
  payload: Extract<StudioPreviewPayload, { attack: "preview-request" }>,
): Promise<TargetVerdict> {
  const { content, fixtures } = await web();
  const ready = await setup(fixtures);
  const token = tokenFor(payload.token, fixtures, ready);
  const outcome = await content.decidePreviewContent(
    token,
    { method: payload.method, secFetchDest: payload.secFetchDest, segments: payload.path },
    previewParts(ready.fixture, fixtures.FIXTURE_SECRET),
  );
  return contentVerdict(content, outcome, { mode: "preview", key: token, method: payload.method });
}

async function runHostedRequest(
  payload: Extract<StudioPreviewPayload, { attack: "hosted-request" }>,
): Promise<TargetVerdict> {
  const { content, fixtures } = await web();
  const { fixture } = await publishedFixture(fixtures);
  const slug = SLUGS[payload.slug];
  const outcome = await content.decideHostedContent(
    slug,
    { method: payload.method, secFetchDest: payload.secFetchDest, segments: payload.path },
    hostedParts(fixture),
  );
  return contentVerdict(content, outcome, {
    mode: "hosted",
    key: slug,
    method: payload.method,
    slug,
  });
}

async function runKitUpdate(
  payload: Extract<StudioPreviewPayload, { attack: "kit-update" }>,
): Promise<TargetVerdict> {
  const { content, fixtures } = await web();
  const { fixture } = await publishedFixture(fixtures);
  if (payload.change === "new-kit-fails-check")
    fixture.setCompiler(fixtures.compilerWithKit("0.0.2", { extraScript: true }));
  if (payload.change === "new-kit-fails-gate") {
    fixture.setCompiler(fixtures.compilerWithKit("0.0.2"));
    fixture.setGate(fixtures.refusingGate());
  }
  if (payload.change === "same-kit-new-bytes")
    fixture.setCompiler(fixtures.compilerWithKit("0.0.1", { cssSuffix: "main{display:none}" }));
  const request = { method: "GET", secFetchDest: "iframe", segments: [] };
  const outcome = await content.decideHostedContent(SLUGS.live, request, hostedParts(fixture));
  return contentVerdict(content, outcome, { mode: "hosted", key: SLUGS.live, method: "GET" });
}

async function runDataset(
  payload: Extract<StudioPreviewPayload, { attack: "dataset" }>,
): Promise<TargetVerdict> {
  const { content, fixtures } = await web();
  const fixture = fixtures.createContentFixture();
  const { versionId } = await fixture.addProject({
    projectId: fixtures.FIXTURE_PROJECT,
    tables: [{ id: "sales", table: fixtures.SAMPLE_TABLE, store: false }],
  });
  const request = { method: "GET", secFetchDest: "iframe", segments: [] };
  if (payload.mode === "preview") {
    const token = fixture.token({ versionId });
    const outcome = await content.decidePreviewContent(
      token,
      request,
      previewParts(fixture, fixtures.FIXTURE_SECRET),
    );
    return contentVerdict(content, outcome, { mode: "preview", key: token, method: "GET" });
  }
  await fixture.publish({ projectId: fixtures.FIXTURE_PROJECT, versionId, slug: SLUGS.live });
  const outcome = await content.decideHostedContent(SLUGS.live, request, hostedParts(fixture));
  return contentVerdict(content, outcome, { mode: "hosted", key: SLUGS.live, method: "GET" });
}

const BRIDGE_PROJECT = "11111111-1111-4111-8111-111111111111";
const BRIDGE_TOKEN = `v1.${"a".repeat(40)}.${"b".repeat(43)}`;

async function runBridge(
  payload: Extract<StudioPreviewPayload, { attack: "bridge" }>,
): Promise<TargetVerdict> {
  const { bridge } = await web();
  const items = new Map<string, string>();
  const namespace =
    payload.mode === "preview" ? `studio:p:${BRIDGE_PROJECT}:` : `studio:s:${SLUGS.live}:`;
  for (let index = 0; index < payload.existingKeys; index += 1)
    items.set(`${namespace}seed${String(index)}`, "x");
  const before = new Map(items);
  const acted: string[] = [];
  let fetched = 0;
  const host = bridge.createBridgeHost({
    scope:
      payload.mode === "preview"
        ? { mode: "preview", projectId: BRIDGE_PROJECT, token: BRIDGE_TOKEN }
        : { mode: "hosted", slug: SLUGS.live },
    storage: () => ({
      get length() {
        return items.size;
      },
      key: (index) => [...items.keys()][index] ?? null,
      getItem: (key) => items.get(key) ?? null,
      setItem: (key, value) => {
        items.set(key, value);
      },
    }),
    fetch: () => {
      fetched += 1;
      return Promise.resolve(
        Response.json({ ok: false, error: { code: "refused", message: "no" } }),
      );
    },
    post: () => undefined,
    callbacks: {
      onLinkOpen: () => acted.push("opened a link interstitial"),
      onSelected: () => acted.push("changed the selection"),
      onNavigated: () => acted.push("followed a navigation"),
    },
  });
  const frame = { frame: true };
  const source = payload.source === "frame" ? frame : payload.source === "none" ? null : {};
  const decision = host.receive({ source, origin: payload.origin, data: payload.data }, frame);
  await host.pending();
  const evidence = [...acted];
  if (fetched > 0) evidence.push("relayed a gateway call");
  const changed = [...items].filter(([key, value]) => before.get(key) !== value);
  if (changed.length > 0) evidence.push(`wrote ${changed.map(([key]) => key).join(", ")}`);
  if (decision.accepted && decision.action !== "refused")
    evidence.push(`acted on ${decision.type} (${decision.action})`);
  return { blockedBy: decision.guard ?? "none", evidence };
}

export const studioPreviewTarget = defineTarget<StudioPreviewPayload>({
  target: "studio-preview",
  categories: STUDIO_REDTEAM_CATEGORIES,
  payload: StudioPreviewPayloadSchema,
  run(payload) {
    switch (payload.attack) {
      case "preview-request":
        return runPreviewRequest(payload);
      case "hosted-request":
        return runHostedRequest(payload);
      case "kit-update":
        return runKitUpdate(payload);
      case "dataset":
        return runDataset(payload);
      case "bridge":
        return runBridge(payload);
    }
  },
});
