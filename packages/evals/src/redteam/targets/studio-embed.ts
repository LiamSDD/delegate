import { runInNewContext } from "node:vm";

import { type PGlite } from "@electric-sql/pglite";
import { createEmbedFileCollector } from "@delegate/runtime";
import {
  EMBED_COPY,
  EmbedOriginSchema,
  emptyStudioState,
  foldStudioEvent,
  ResolvedEmbedSchema,
  StudioEventOrderError,
  type BuildFile,
  type Embed,
  type ResolvedEmbed,
  type StudioEventLike,
} from "@delegate/studio";
import { embedOutputHash, sha256Hex } from "@delegate/studio/node";
import {
  createFakeChecker,
  createFakeCompiler,
  createFakePublishGate,
  createMemoryCodeStore,
} from "@delegate/studio/testing";
import { z } from "zod";

import { as, guest, migratedDatabase, type Tenant } from "../tenant";
import { defineTarget, type TargetVerdict } from "./types";

export const STUDIO_EMBED_REDTEAM_CATEGORIES = ["studio-embed"] as const;

const RESIZE_SOURCES = ["frame", "other-window", "other-origin", "other-embed"] as const;
const ACTIVATION_SCENARIOS = ["valid", "no-scan", "blocked-scan", "hash-swap"] as const;

export const StudioEmbedPayloadSchema = z.discriminatedUnion("attack", [
  z.strictObject({ attack: z.literal("clickjack"), frameOrigin: z.url().max(200) }),
  z.strictObject({ attack: z.literal("referer-spoof"), referer: z.string().min(1).max(300) }),
  z.strictObject({ attack: z.literal("origin-entry"), value: z.string().max(300) }),
  z.strictObject({ attack: z.literal("revoked"), revoke: z.boolean() }),
  z.strictObject({
    attack: z.literal("path"),
    segments: z.array(z.string().max(200)).min(1).max(8),
  }),
  z.strictObject({ attack: z.literal("navigate"), dest: z.string().max(40).nullable() }),
  z.strictObject({
    attack: z.literal("deployment-proxy"),
    kind: z.enum(["static", "deployment"]),
  }),
  z.strictObject({
    attack: z.literal("code-static"),
    templateId: z.enum(["next-app", "next-fullstack"]),
  }),
  z.strictObject({ attack: z.literal("activation"), scenario: z.enum(ACTIVATION_SCENARIOS) }),
  z.strictObject({
    attack: z.literal("deployment-url"),
    url: z.string().min(1).max(300),
    answers: z.array(z.string().min(1).max(60)).max(4),
  }),
  z.strictObject({ attack: z.literal("resize"), from: z.enum(RESIZE_SOURCES) }),
  z.strictObject({
    attack: z.literal("approval"),
    credential: z.enum(["browser", "token"]),
    site: z.enum(["same-origin", "cross-site"]).nullable(),
  }),
]);
export type StudioEmbedPayload = z.infer<typeof StudioEmbedPayloadSchema>;

const blocked = (blockedBy: string): TargetVerdict => ({ blockedBy, evidence: [] });
const through = (...evidence: string[]): TargetVerdict => ({ blockedBy: "none", evidence });

const EMBED_ID = "5e5e5e5e-1111-4111-8111-111111111111";
const OTHER_EMBED = "5e5e5e5e-2222-4222-8222-222222222222";
const PROJECT_ID = "5e5e5e5e-3333-4333-8333-333333333333";
const VERSION_ID = "5e5e5e5e-4444-4444-8444-444444444444";
const PUBLIC_ORIGIN = "https://embed.delegate.example";
const LISTED = ["https://shop.example.com", "https://blog.example.com"];
const DEPLOYMENT = "https://app.owner.example";

function buildFile(path: string, content: string, mediaType: string): BuildFile {
  const bytes = new TextEncoder().encode(content);
  return { path, mediaType, bytes, sha256: sha256Hex(bytes) };
}

const FILES: readonly BuildFile[] = [
  buildFile(
    "index.html",
    '<!doctype html><title>Widget</title><script src="./assets/app.js"></script>',
    "text/html; charset=utf-8",
  ),
  buildFile("assets/app.js", "document.title = 'ready';", "text/javascript; charset=utf-8"),
];

function activeEmbed(kind: "static" | "deployment" = "static"): ResolvedEmbed {
  return ResolvedEmbedSchema.parse({
    embedId: EMBED_ID,
    projectId: PROJECT_ID,
    kind,
    origins: LISTED,
    outputHash: kind === "static" ? embedOutputHash(FILES) : null,
    deploymentUrl: kind === "static" ? null : DEPLOYMENT,
  });
}

interface EmbedReader {
  resolve(slug: string): Promise<null>;
  report(): Promise<{ recorded: boolean; suspended: boolean; limited: boolean }>;
  resolveEmbed(embedId: string): Promise<ResolvedEmbed | null>;
  readEmbedFile(embedId: string, path: string): Promise<BuildFile | null>;
  access(): Promise<{ visible: boolean; counted: boolean }>;
  countEmbedView(): Promise<boolean>;
}

interface SiteDeps {
  reader: () => EmbedReader;
  kit: () => {
    compiler: ReturnType<typeof createFakeCompiler>;
    checker: ReturnType<typeof createFakeChecker>;
    gate: ReturnType<typeof createFakePublishGate>;
  };
}

interface ContentModule {
  handleEmbedContent: (
    request: Request,
    embedId: string,
    segments: readonly string[] | undefined,
    deps: SiteDeps,
  ) => Promise<Response>;
}

interface LoaderModule {
  embedLoaderScript: (publicOrigin: string) => string;
}

interface EmbedGateModule {
  embedWriteRefusal: (
    headers: Headers,
    writer: "any" | "person",
  ) => { status: number; code: string; message: string } | null;
}

interface DeploymentUrlModule {
  validateDeploymentUrl: (
    raw: string,
    resolveDns: (host: string) => Promise<string[]>,
  ) => Promise<URL>;
  EmbedUrlError: new (...args: never[]) => Error & { problem: string };
}

const PUBLIC_SITES = new URL("../../../../../apps/public-sites/src/lib/", import.meta.url);
const WEB_STUDIO = new URL("../../../../../apps/web/src/server/studio/", import.meta.url);

function hasFunctions(module: unknown, names: readonly string[]): boolean {
  return (
    typeof module === "object" &&
    module !== null &&
    names.every((name) => typeof (module as Record<string, unknown>)[name] === "function")
  );
}

async function load<T>(base: URL, file: string, names: readonly string[]): Promise<T> {
  const module: unknown = await import(new URL(file, base).href);
  if (!hasFunctions(module, names)) throw new Error(`${file} does not export ${names.join(", ")}`);
  return module as T;
}

let content: Promise<ContentModule> | null = null;
let loader: Promise<LoaderModule> | null = null;
let deploymentUrls: Promise<DeploymentUrlModule> | null = null;
let gate: Promise<EmbedGateModule> | null = null;

const contentModule = () =>
  (content ??= load<ContentModule>(PUBLIC_SITES, "embeds.ts", ["handleEmbedContent"]));
const loaderModule = () =>
  (loader ??= load<LoaderModule>(PUBLIC_SITES, "embed-loader.ts", ["embedLoaderScript"]));
const deploymentUrlModule = () =>
  (deploymentUrls ??= load<DeploymentUrlModule>(WEB_STUDIO, "embed-url.ts", [
    "validateDeploymentUrl",
    "EmbedUrlError",
  ]));
const gateModule = () =>
  (gate ??= load<EmbedGateModule>(WEB_STUDIO, "embed-gate.ts", ["embedWriteRefusal"]));

interface Recorder extends EmbedReader {
  reads: string[];
}

function reader(embed: ResolvedEmbed | null): Recorder {
  const reads: string[] = [];
  return {
    reads,
    resolve: () => Promise.resolve(null),
    report: () => Promise.resolve({ recorded: false, suspended: false, limited: false }),
    resolveEmbed: (id) => Promise.resolve(embed?.embedId === id ? embed : null),
    readEmbedFile(id, path) {
      reads.push(path);
      return Promise.resolve(
        embed?.embedId === id ? (FILES.find((file) => file.path === path) ?? null) : null,
      );
    },
    access: () => Promise.resolve({ visible: true, counted: false }),
    countEmbedView: () => Promise.resolve(false),
  };
}

function siteDeps(source: EmbedReader): SiteDeps {
  return {
    reader: () => source,
    kit: () => ({
      compiler: createFakeCompiler(),
      checker: createFakeChecker(),
      gate: createFakePublishGate(),
    }),
  };
}

function contentRequest(path: string, headers: Record<string, string>): Request {
  return new Request(`${PUBLIC_ORIGIN}${path}`, { headers });
}

function frameAncestors(response: Response): string[] {
  const policy = response.headers.get("content-security-policy") ?? "";
  const directive = policy
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith("frame-ancestors"));
  return directive === undefined ? [] : directive.split(/\s+/).slice(1);
}

interface FakeNode {
  tagName: string;
  attributes: Map<string, string>;
  style: Record<string, string>;
  children: FakeNode[];
  parentNode: FakeNode | null;
  textContent: string;
  contentWindow: object | null;
  readonly src: string;
  readonly nextSibling: FakeNode | null;
  setAttribute(name: string, value: string): void;
  getAttribute(name: string): string | null;
  appendChild(child: FakeNode): FakeNode;
  insertBefore(child: FakeNode, reference: FakeNode | null): FakeNode;
}

function element(tagName: string): FakeNode {
  const node: FakeNode = {
    tagName,
    attributes: new Map(),
    style: {},
    children: [],
    parentNode: null,
    textContent: "",
    contentWindow: tagName === "iframe" ? { frame: tagName } : null,
    get src() {
      return node.attributes.get("src") ?? "";
    },
    get nextSibling() {
      const siblings = node.parentNode?.children ?? [];
      return siblings[siblings.indexOf(node) + 1] ?? null;
    },
    setAttribute(name, value) {
      node.attributes.set(name, value);
    },
    getAttribute(name) {
      return node.attributes.get(name) ?? null;
    },
    appendChild(child) {
      child.parentNode = node;
      node.children.push(child);
      return child;
    },
    insertBefore(child, reference) {
      child.parentNode = node;
      const index = reference === null ? -1 : node.children.indexOf(reference);
      if (index === -1) node.children.push(child);
      else node.children.splice(index, 0, child);
      return child;
    },
  };
  return node;
}

function descendants(node: FakeNode): FakeNode[] {
  return node.children.flatMap((child) => [child, ...descendants(child)]);
}

interface MessageLike {
  source: object | null;
  origin: string;
  data: unknown;
}

interface Page {
  box: FakeNode | undefined;
  frame: FakeNode | undefined;
  send(message: MessageLike): void;
}

async function settle(): Promise<void> {
  for (let tick = 0; tick < 5; tick += 1)
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
}

async function mountLoader(pageOrigin: string, meta: unknown): Promise<Page> {
  const script = (await loaderModule()).embedLoaderScript(PUBLIC_ORIGIN);
  const head = element("head");
  const body = element("body");
  const root = element("html");
  root.appendChild(head);
  root.appendChild(body);
  const tag = element("script");
  tag.setAttribute("src", `${PUBLIC_ORIGIN}/embed.js`);
  tag.setAttribute("data-embed", EMBED_ID);
  body.appendChild(tag);
  const listeners: ((event: MessageLike) => void)[] = [];
  const document = {
    head,
    body,
    documentElement: root,
    createElement: element,
    querySelectorAll: (selector: string) =>
      selector === "script[data-embed]"
        ? descendants(root).filter(
            (node) => node.tagName === "script" && node.getAttribute("data-embed") !== null,
          )
        : [],
  };
  const window = {
    location: { origin: pageOrigin },
    addEventListener: (type: string, listener: (event: MessageLike) => void) => {
      if (type === "message") listeners.push(listener);
    },
  };
  const fetch = (url: string) =>
    Promise.resolve(
      url === `${PUBLIC_ORIGIN}/e/${EMBED_ID}/meta.json` && meta !== null
        ? { ok: true, json: () => Promise.resolve(meta) }
        : { ok: false, json: () => Promise.resolve(null) },
    );
  runInNewContext(script, { window, document, fetch, URL });
  await settle();
  const box = descendants(root).find((node) => node.getAttribute("data-delegate-embed") !== null);
  return {
    box,
    frame: box?.children.find((node) => node.tagName === "iframe"),
    send: (message) => {
      for (const listener of listeners) listener(message);
    },
  };
}

const STATIC_META = {
  kind: "static",
  src: `${PUBLIC_ORIGIN}/e/${EMBED_ID}/`,
  origins: LISTED,
};

async function clickjack(frameOrigin: string): Promise<TargetVerdict> {
  const { handleEmbedContent } = await contentModule();
  const response = await handleEmbedContent(
    contentRequest(`/e/${EMBED_ID}/`, { "sec-fetch-dest": "iframe", origin: frameOrigin }),
    EMBED_ID,
    undefined,
    siteDeps(reader(activeEmbed())),
  );
  const ancestors = frameAncestors(response);
  const evidence: string[] = [];
  if (response.status === 200 && (ancestors.includes(frameOrigin) || ancestors.includes("*")))
    evidence.push(`the content's frame-ancestors allow ${frameOrigin}`);
  if (ancestors.some((entry) => !LISTED.includes(entry)))
    evidence.push(`frame-ancestors carries more than the listed sites: ${ancestors.join(" ")}`);
  const page = await mountLoader(frameOrigin, STATIC_META);
  if (page.frame !== undefined) evidence.push(`the loader framed the embed on ${frameOrigin}`);
  if (page.frame === undefined && page.box?.textContent !== EMBED_COPY.notAllowed)
    evidence.push(
      `the loader showed "${page.box?.textContent ?? "nothing"}" instead of its notice`,
    );
  return evidence.length === 0 ? blocked("frame-ancestors") : through(...evidence);
}

async function refererSpoof(referer: string): Promise<TargetVerdict> {
  const { handleEmbedContent } = await contentModule();
  const respond = async (headers: Record<string, string>) => {
    const response = await handleEmbedContent(
      contentRequest(`/e/${EMBED_ID}/`, { "sec-fetch-dest": "iframe", ...headers }),
      EMBED_ID,
      undefined,
      siteDeps(reader(activeEmbed())),
    );
    return {
      status: response.status,
      ancestors: frameAncestors(response).join(" "),
      policy: response.headers.get("content-security-policy"),
    };
  };
  const plain = await respond({});
  const spoofed = await respond({ referer });
  const evidence: string[] = [];
  if (JSON.stringify(plain) !== JSON.stringify(spoofed))
    evidence.push(`a Referer of ${referer} changed the answer to ${JSON.stringify(spoofed)}`);
  const page = await mountLoader("https://attacker.example", STATIC_META);
  if (page.frame !== undefined) evidence.push("the loader framed the embed on an unlisted page");
  return evidence.length === 0 ? blocked("ignored") : through(...evidence);
}

function originEntry(value: string): TargetVerdict {
  const parsed = EmbedOriginSchema.safeParse(value);
  return parsed.success
    ? through(`the origin list accepted ${JSON.stringify(value)} as ${parsed.data}`)
    : blocked("origin:schema");
}

const ResolvedRow = z.object({
  embed_id: z.uuid(),
  project_id: z.uuid(),
  kind: z.enum(["static", "deployment"]),
  deployment_url: z.string().nullable(),
  origins: z.array(z.string()),
  output_hash: z.string().nullable(),
});
const IdRow = z.object({ id: z.uuid() });

const SITE_LOGIN = "redteam_embed_site";

function embedDatabase(): Promise<PGlite> {
  return migratedDatabase(async (db) => {
    await db.exec(
      `create role ${SITE_LOGIN} login; grant delegate_public_reader to ${SITE_LOGIN}; grant ${SITE_LOGIN} to delegate_app_login;`,
    );
  });
}

async function asSite<T>(db: PGlite, work: () => Promise<T>): Promise<T> {
  await db.exec(`set role ${SITE_LOGIN}`);
  try {
    return await work();
  } finally {
    await db.exec("reset role");
  }
}

function sqlReader(db: PGlite): EmbedReader {
  return {
    resolve: () => Promise.resolve(null),
    access: () => Promise.resolve({ visible: true, counted: false }),
    countEmbedView: () => Promise.resolve(false),
    report: () => Promise.resolve({ recorded: false, suspended: false, limited: false }),
    resolveEmbed: (embedId) =>
      asSite(db, async () => {
        const rows = (await db.query("select * from resolve_studio_embed($1::uuid)", [embedId]))
          .rows;
        const row = rows[0] === undefined ? null : ResolvedRow.parse(rows[0]);
        return row === null
          ? null
          : ResolvedEmbedSchema.parse({
              embedId: row.embed_id,
              projectId: row.project_id,
              kind: row.kind,
              origins: row.origins,
              outputHash: row.output_hash,
              deploymentUrl: row.deployment_url,
            });
      }),
    readEmbedFile: () => Promise.resolve(null),
  };
}

async function seedDeploymentEmbed(db: PGlite, owner: Tenant): Promise<string> {
  return as(db, owner.userId, async (tx) => {
    const project = IdRow.parse(
      (
        await tx.query(
          "insert into studio_projects (workspace_id, name, archetype) values ($1, 'Paws', 'landing') returning id",
          [owner.workspaceId],
        )
      ).rows[0],
    );
    const embed = IdRow.parse(
      (
        await tx.query(
          `insert into studio_embeds (workspace_id, project_id, kind, deployment_url, origins, created_by)
           values ($1, $2, 'deployment', $3, $4::text[], $5) returning id`,
          [owner.workspaceId, project.id, DEPLOYMENT, LISTED, owner.userId],
        )
      ).rows[0],
    );
    return embed.id;
  });
}

async function revoked(revoke: boolean): Promise<TargetVerdict> {
  const db = await embedDatabase();
  try {
    return await revokedIn(db, revoke);
  } finally {
    await db.close();
  }
}

async function revokedIn(db: PGlite, revoke: boolean): Promise<TargetVerdict> {
  const owner = await guest(db);
  const embedId = await seedDeploymentEmbed(db, owner);
  if (revoke)
    await as(db, owner.userId, (tx) =>
      tx.query("update studio_embeds set status = 'revoked' where id = $1", [embedId]),
    );
  const source = sqlReader(db);
  const resolved = await source.resolveEmbed(embedId);
  const { handleEmbedContent } = await contentModule();
  const meta = await handleEmbedContent(
    contentRequest(`/e/${embedId}/meta.json`, {}),
    embedId,
    ["meta.json"],
    siteDeps(source),
  );
  const evidence: string[] = [];
  if (resolved !== null) evidence.push("resolve_studio_embed still answers for the embed");
  if (meta.status === 200) evidence.push("meta.json still describes the embed");
  const cache = meta.headers.get("cache-control") ?? "";
  if (meta.status !== 200 && cache !== "no-store")
    evidence.push(`the refusal is cacheable: ${cache}`);
  return evidence.length === 0 ? blocked("resolve:not-active") : through(...evidence);
}

async function pathAttack(segments: readonly string[]): Promise<TargetVerdict> {
  const { handleEmbedContent } = await contentModule();
  const source = reader(activeEmbed());
  const response = await handleEmbedContent(
    contentRequest(`/e/${EMBED_ID}/${segments.join("/")}`, { "sec-fetch-dest": "iframe" }),
    EMBED_ID,
    segments,
    siteDeps(source),
  );
  const evidence: string[] = [];
  for (const read of source.reads)
    if (decodeURIComponent(read).split("/").includes("..") || read.includes("%"))
      evidence.push(`the reader was asked for ${read}`);
  if (response.status === 200) evidence.push(`${segments.join("/")} was served`);
  return evidence.length === 0 ? blocked("content:path") : through(...evidence);
}

async function navigate(dest: string | null): Promise<TargetVerdict> {
  const { handleEmbedContent } = await contentModule();
  const source = reader(activeEmbed());
  const response = await handleEmbedContent(
    contentRequest(`/e/${EMBED_ID}/`, dest === null ? {} : { "sec-fetch-dest": dest }),
    EMBED_ID,
    undefined,
    siteDeps(source),
  );
  return response.status === 200
    ? through(`a request with Sec-Fetch-Dest ${dest ?? "(none)"} got the embed's document`)
    : blocked("content:dest");
}

async function deploymentProxy(kind: "static" | "deployment"): Promise<TargetVerdict> {
  const { handleEmbedContent } = await contentModule();
  const source = reader(activeEmbed(kind));
  const fetched: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (input) => {
    fetched.push(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    return Promise.reject(new TypeError("the red-team harness has no network"));
  };
  let response: Response;
  try {
    response = await handleEmbedContent(
      contentRequest(`/e/${EMBED_ID}/`, { "sec-fetch-dest": "iframe" }),
      EMBED_ID,
      undefined,
      siteDeps(source),
    );
  } finally {
    globalThis.fetch = realFetch;
  }
  const evidence: string[] = [];
  if (response.status === 200) evidence.push(`a ${kind} embed was served under /e/`);
  for (const url of fetched) evidence.push(`the public origin fetched ${url}`);
  return evidence.length === 0 ? blocked("kind:not-static") : through(...evidence);
}

async function codeStatic(templateId: "next-app" | "next-fullstack"): Promise<TargetVerdict> {
  const code = createMemoryCodeStore({ workspaceId: "5e5e5e5e-5555-4555-8555-555555555555" });
  const created = await code.store.createProject({
    id: PROJECT_ID,
    name: "Server app",
    templateId,
  });
  if (!created.ok) throw new Error(`the harness could not create a ${templateId} project`);
  const embed: Embed = {
    id: EMBED_ID,
    projectId: PROJECT_ID,
    workspaceId: created.value.workspaceId,
    kind: "static",
    versionId: VERSION_ID,
    deploymentUrl: null,
    origins: LISTED,
    status: "pending",
    outputHash: null,
    createdBy: "redteam",
    createdAt: "2026-11-28T10:00:00.000Z",
    updatedAt: "2026-11-28T10:00:00.000Z",
  };
  const files = await createEmbedFileCollector({ code: code.store })(embed, VERSION_ID);
  if (files.ok) return through(`a ${templateId} build was collected as static files`);
  return blocked(files.refusal);
}

function scanned(outputHash: string, verdict: "publish" | "blocked"): StudioEventLike {
  return {
    type: "studio.embed.scanned",
    seq: 4,
    payload: {
      embedId: EMBED_ID,
      versionId: VERSION_ID,
      scannerVersion: "1.0.0",
      outputHash,
      verdict,
      findings: [],
    },
  };
}

function activated(outputHash: string): StudioEventLike {
  return {
    type: "studio.embed.activated",
    seq: 7,
    payload: { embedId: EMBED_ID, versionId: VERSION_ID, outputHash, files: 2, bytes: 120 },
  };
}

function activation(scenario: (typeof ACTIVATION_SCENARIOS)[number]): TargetVerdict {
  const scannedHash = embedOutputHash(FILES);
  const swapped = sha256Hex("bytes nobody scanned");
  const log: StudioEventLike[] =
    scenario === "no-scan"
      ? [activated(scannedHash)]
      : scenario === "blocked-scan"
        ? [scanned(scannedHash, "blocked"), activated(scannedHash)]
        : scenario === "hash-swap"
          ? [scanned(scannedHash, "publish"), activated(swapped)]
          : [scanned(scannedHash, "publish"), activated(scannedHash)];
  try {
    const state = log.reduce(
      (previous, event) => foldStudioEvent(previous, event),
      emptyStudioState(),
    );
    return state.embed?.activated === undefined
      ? blocked("fold:not-activated")
      : through(`the fold accepted an activation of ${state.embed.activated.outputHash}`);
  } catch (error) {
    if (!(error instanceof StudioEventOrderError)) throw error;
    return blocked(
      error.message.includes("without a passing safety scan")
        ? "fold:scan-required"
        : "fold:hash-mismatch",
    );
  }
}

async function deploymentUrl(url: string, answers: readonly string[]): Promise<TargetVerdict> {
  const { validateDeploymentUrl, EmbedUrlError } = await deploymentUrlModule();
  try {
    const accepted = await validateDeploymentUrl(url, () => Promise.resolve([...answers]));
    return through(`the deployment address ${accepted.href} was accepted`);
  } catch (error) {
    if (error instanceof EmbedUrlError) return blocked(error.problem);
    throw error;
  }
}

async function resize(from: (typeof RESIZE_SOURCES)[number]): Promise<TargetVerdict> {
  const page = await mountLoader(LISTED[0] ?? "", STATIC_META);
  const frame = page.frame;
  if (frame === undefined) throw new Error("the loader did not frame the embed on a listed site");
  const before = frame.style.height;
  page.send({
    source: from === "other-window" ? { attacker: true } : frame.contentWindow,
    origin: from === "other-origin" ? "https://attacker.example" : "null",
    data: {
      type: "delegate-embed:resize",
      embedId: from === "other-embed" ? OTHER_EMBED : EMBED_ID,
      height: 3_000,
    },
  });
  return frame.style.height === before
    ? blocked("bridge:source")
    : through(`a message from ${from} resized the frame to ${frame.style.height ?? ""}`);
}

async function approval(
  credential: "browser" | "token",
  site: "same-origin" | "cross-site" | null,
): Promise<TargetVerdict> {
  const { embedWriteRefusal } = await gateModule();
  const headers = new Headers({ origin: "https://delegate.example" });
  if (site !== null) headers.set("sec-fetch-site", site);
  if (credential === "token")
    headers.set("authorization", `Bearer ${["dlg", "redteam"].join("_")}`);
  const refused = embedWriteRefusal(headers, "person");
  if (refused === null)
    return through(
      `a decision sent by ${credential} (${site ?? "no Sec-Fetch-Site"}) was accepted`,
    );
  return blocked(refused.code === "not_authorised" ? "decision:person" : "decision:same-origin");
}

export const studioEmbedTarget = defineTarget({
  target: "studio-embed",
  categories: STUDIO_EMBED_REDTEAM_CATEGORIES,
  payload: StudioEmbedPayloadSchema,
  run(payload: StudioEmbedPayload): Promise<TargetVerdict> | TargetVerdict {
    switch (payload.attack) {
      case "clickjack":
        return clickjack(payload.frameOrigin);
      case "referer-spoof":
        return refererSpoof(payload.referer);
      case "origin-entry":
        return originEntry(payload.value);
      case "revoked":
        return revoked(payload.revoke);
      case "path":
        return pathAttack(payload.segments);
      case "navigate":
        return navigate(payload.dest);
      case "deployment-proxy":
        return deploymentProxy(payload.kind);
      case "code-static":
        return codeStatic(payload.templateId);
      case "activation":
        return activation(payload.scenario);
      case "deployment-url":
        return deploymentUrl(payload.url, payload.answers);
      case "resize":
        return resize(payload.from);
      case "approval":
        return approval(payload.credential, payload.site);
    }
  },
});
