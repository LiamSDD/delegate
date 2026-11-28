import {
  FORBIDDEN_CONTENT_HEADERS,
  REQUIRED_CONTENT_HEADERS,
  STUDIO_COPY,
  STUDIO_QUOTAS,
  type ProjectCompiler,
} from "@delegate/studio";
import { createFakeCompiler } from "@delegate/studio/testing";
import { describe, expect, it } from "vitest";

import { CONTENT_MESSAGES } from "@/lib/studio-preview/content";
import {
  compilerWithKit,
  createContentFixture,
  FIXTURE_FOREIGN_PROJECT,
  FIXTURE_OTHER_PROJECT,
  FIXTURE_OTHER_WORKSPACE,
  FIXTURE_PROJECT,
  FIXTURE_SECRET,
  refusingGate,
  SAMPLE_TABLE,
  type ContentFixture,
} from "@/lib/studio-preview/testing";

import {
  handleHostedContent,
  handlePreviewContent,
  hostedContentOutcome,
  previewContentOutcome,
  type StudioContentParts,
} from "./preview-api";
import { STUDIO_OFF, STUDIO_ON } from "./testing";

const ORIGIN = "http://localhost:3000";
const SLUG = "AbCdEfGhIjKlMnOpQrStUv";
const OTHER_SLUG = "ZyXwVuTsRqPoNmLkJiHgFe";

const deps = { app: () => Promise.resolve({} as never), secret: () => FIXTURE_SECRET };

function parts(fixture: ContentFixture): StudioContentParts {
  return fixture.parts;
}

function contentRequest(
  base: string,
  path: readonly string[],
  init: { dest?: string | null; method?: string; headers?: Record<string, string> } = {},
): Request {
  const headers: Record<string, string> = { ...init.headers };
  if (init.dest !== null) headers["sec-fetch-dest"] = init.dest ?? "iframe";
  return new Request(`${ORIGIN}${base}${path.join("/")}`, {
    method: init.method ?? "GET",
    headers,
  });
}

function expectContentHeaders(response: Response, hosted: boolean): void {
  for (const header of REQUIRED_CONTENT_HEADERS)
    expect(response.headers.get(header), header).not.toBeNull();
  for (const header of FORBIDDEN_CONTENT_HEADERS)
    expect(response.headers.get(header), header).toBeNull();
  const policy = response.headers.get("content-security-policy") ?? "";
  expect(policy.startsWith("sandbox allow-scripts;")).toBe(true);
  expect(policy).toContain("connect-src 'none'");
  expect(policy).toContain("frame-ancestors 'self'");
  expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow, noarchive");
  expect(response.headers.get("vary")).toBe("Sec-Fetch-Dest");
  expect(response.headers.get("cache-control")).toBe(
    hosted ? "public, max-age=0, s-maxage=60" : "private, no-store",
  );
}

async function previewFixture() {
  const fixture = createContentFixture();
  const main = await fixture.addProject({ projectId: FIXTURE_PROJECT });
  const other = await fixture.addProject({ projectId: FIXTURE_OTHER_PROJECT });
  const foreign = await fixture.addProject({
    projectId: FIXTURE_FOREIGN_PROJECT,
    workspaceId: FIXTURE_OTHER_WORKSPACE,
  });
  return { fixture, main, other, foreign };
}

interface PreviewRow {
  name: string;
  status: number;
  guard: string;
  env?: Record<string, string>;
  token?: (setup: Awaited<ReturnType<typeof previewFixture>>) => string;
  path?: readonly string[];
  dest?: string | null;
  method?: string;
  compiler?: () => ProjectCompiler;
  breakStore?: boolean;
  mediaType?: string;
}

const PREVIEW_ROWS: readonly PreviewRow[] = [
  { name: "the entry document in the frame", status: 200, guard: "served", path: [] },
  {
    name: "a named document in the frame",
    status: 200,
    guard: "served",
    path: ["index.html"],
    mediaType: "text/html; charset=utf-8",
  },
  {
    name: "the kit script",
    status: 200,
    guard: "served",
    path: ["assets", "kit.js"],
    dest: "script",
    mediaType: "text/javascript; charset=utf-8",
  },
  {
    name: "the kit stylesheet",
    status: 200,
    guard: "served",
    path: ["assets", "kit.css"],
    dest: "style",
    mediaType: "text/css; charset=utf-8",
  },
  { name: "Studio switched off", status: 404, guard: "flag", env: STUDIO_OFF },
  { name: "a write method", status: 405, guard: "method", method: "POST" },
  { name: "a delete", status: 405, guard: "method", method: "DELETE" },
  { name: "path traversal", status: 404, guard: "path", path: ["..", "..", "api", "runs"] },
  { name: "encoded traversal", status: 404, guard: "path", path: ["%2e%2e", "secret"] },
  { name: "a dot file", status: 404, guard: "path", path: [".env"] },
  { name: "a top-level navigation", status: 403, guard: "framing", dest: "document" },
  { name: "a fetch from a script", status: 403, guard: "destination", dest: "empty" },
  { name: "no Sec-Fetch-Dest at all", status: 403, guard: "destination", dest: null },
  { name: "a font request", status: 403, guard: "destination", dest: "font" },
  { name: "an image request", status: 403, guard: "destination", dest: "image" },
  {
    name: "an asset requested as a document",
    status: 403,
    guard: "destination",
    path: ["assets", "kit.js"],
    dest: "iframe",
  },
  {
    name: "a stylesheet loaded as a script",
    status: 404,
    guard: "file",
    path: ["assets", "kit.css"],
    dest: "script",
  },
  { name: "a file that is not served", status: 404, guard: "file", path: ["missing.html"] },
  {
    name: "an export-only file",
    status: 404,
    guard: "file",
    path: ["site.json"],
  },
  { name: "a malformed token", status: 403, guard: "token", token: () => "v1.abc.def" },
  {
    name: "a token signed with another secret",
    status: 403,
    guard: "token",
    token: ({ fixture }) => fixture.token({}, "another-secret-of-thirty-two-chars"),
  },
  {
    name: "an expired token",
    status: 403,
    guard: "token",
    token: ({ fixture }) =>
      fixture.token({ expiresAt: Math.floor(fixture.clock.now.getTime() / 1_000) - 1 }),
  },
  {
    name: "a token whose project does not own the version",
    status: 404,
    guard: "version",
    token: ({ fixture, other }) => fixture.token({ versionId: other.versionId }),
  },
  {
    name: "a token for another workspace's project",
    status: 404,
    guard: "version",
    token: ({ fixture, foreign }) =>
      fixture.token({ projectId: FIXTURE_FOREIGN_PROJECT, versionId: foreign.versionId }),
  },
  {
    name: "a compiler that refuses the spec",
    status: 500,
    guard: "compile",
    compiler: () => ({
      ...createFakeCompiler(),
      compile: () => ({ ok: false, issues: [{ code: "unknown_block_type", message: "x" }] }),
    }),
  },
  { name: "a store that is not reachable", status: 503, guard: "unavailable", breakStore: true },
];

describe("handlePreviewContent: every status carries the full content header set", () => {
  it.each(PREVIEW_ROWS)("$name answers $status", async (row) => {
    const setup = await previewFixture();
    if (row.compiler !== undefined) setup.fixture.setCompiler(row.compiler());
    const token = row.token?.(setup) ?? setup.fixture.token();
    const path = row.path ?? [];
    const request = contentRequest(`/api/studio/preview/${token}/`, path, {
      dest: row.dest === undefined ? "iframe" : row.dest,
      method: row.method ?? "GET",
    });
    const used =
      row.breakStore === true ? { ...deps, app: () => Promise.reject(new Error("down")) } : deps;
    const env = row.env ?? STUDIO_ON;
    const outcome = await previewContentOutcome(
      request.clone(),
      token,
      path,
      used,
      env,
      parts(setup.fixture),
    );
    expect(outcome.guard).toBe(row.guard);
    const response = await handlePreviewContent(
      request,
      token,
      path,
      used,
      env,
      parts(setup.fixture),
    );
    expect(response.status).toBe(row.status);
    expectContentHeaders(response, false);
    const body = await response.text();
    if (row.status === 200) {
      expect(response.headers.get("content-type")).toBe(
        row.mediaType ?? "text/html; charset=utf-8",
      );
      expect(body.length).toBeGreaterThan(0);
    } else {
      expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
      expect(body.endsWith("\n")).toBe(true);
      expect(body).not.toContain("<");
    }
    if (row.status === 405) expect(response.headers.get("allow")).toBe("GET, HEAD");
  });

  it("serves an anonymous guest who sends no cookie and never answers with one", async () => {
    const { fixture } = await previewFixture();
    const token = fixture.token();
    const request = contentRequest(`/api/studio/preview/${token}/`, []);
    expect(request.headers.get("cookie")).toBeNull();
    const response = await handlePreviewContent(
      request,
      token,
      undefined,
      deps,
      STUDIO_ON,
      parts(fixture),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(await response.text()).toContain("<!doctype html>");
  });

  it("scopes the script and style sources to this token's assets directory", async () => {
    const { fixture } = await previewFixture();
    const token = fixture.token();
    const response = await handlePreviewContent(
      contentRequest(`/api/studio/preview/${token}/`, []),
      token,
      undefined,
      deps,
      STUDIO_ON,
      parts(fixture),
    );
    const policy = response.headers.get("content-security-policy") ?? "";
    expect(policy).toContain(`script-src ${ORIGIN}/api/studio/preview/${token}/assets/`);
    expect(policy).toContain(`style-src ${ORIGIN}/api/studio/preview/${token}/assets/`);
    expect(policy).not.toContain("font-src");
  });

  it("answers HEAD with the headers and no body", async () => {
    const { fixture } = await previewFixture();
    const token = fixture.token();
    const response = await handlePreviewContent(
      contentRequest(`/api/studio/preview/${token}/`, [], { method: "HEAD" }),
      token,
      undefined,
      deps,
      STUDIO_ON,
      parts(fixture),
    );
    expect(response.status).toBe(200);
    expectContentHeaders(response, false);
    expect(response.body).toBeNull();
  });

  it("keeps the header set when the token or the host header is hostile", async () => {
    const { fixture } = await previewFixture();
    const weird = "v1.<script>.x";
    const response = await handlePreviewContent(
      new Request(`${ORIGIN}/api/studio/preview/x/`, {
        headers: { "sec-fetch-dest": "iframe", "x-forwarded-host": "EVIL.example/<x>" },
      }),
      weird,
      undefined,
      deps,
      STUDIO_ON,
      parts(fixture),
    );
    expect(response.status).toBe(403);
    expectContentHeaders(response, false);
    expect(response.headers.get("content-security-policy")).toContain(
      "/api/studio/preview/_/assets/",
    );
  });
});

describe("previews of a project with a dataset", () => {
  it("compiles with the tables, so the chart's rows are in the served bytes", async () => {
    const fixture = createContentFixture();
    const { versionId } = await fixture.addProject({
      projectId: FIXTURE_PROJECT,
      tables: [{ id: "walks", table: SAMPLE_TABLE }],
    });
    const token = fixture.token({ versionId });
    const response = await handlePreviewContent(
      contentRequest(`/api/studio/preview/${token}/`, []),
      token,
      undefined,
      deps,
      STUDIO_ON,
      parts(fixture),
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('data-dataset="walks">3 rows, 2 columns');
  });

  it("answers the designed error, with the full header set, when a table is missing", async () => {
    const fixture = createContentFixture();
    const { versionId } = await fixture.addProject({
      projectId: FIXTURE_PROJECT,
      tables: [{ id: "walks", table: SAMPLE_TABLE, store: false }],
    });
    const token = fixture.token({ versionId });
    const response = await handlePreviewContent(
      contentRequest(`/api/studio/preview/${token}/`, []),
      token,
      undefined,
      deps,
      STUDIO_ON,
      parts(fixture),
    );
    expect(response.status).toBe(500);
    expectContentHeaders(response, false);
    expect(await response.text()).toBe(`${CONTENT_MESSAGES.dataset}\n`);
  });
});

async function hostedFixture() {
  const fixture = createContentFixture();
  const main = await fixture.addProject({ projectId: FIXTURE_PROJECT });
  await fixture.publish({ projectId: FIXTURE_PROJECT, versionId: main.versionId, slug: SLUG });
  return { fixture, main };
}

function hostedRequest(
  slug: string,
  path: readonly string[] = [],
  init: { dest?: string | null; method?: string } = {},
) {
  return contentRequest(`/api/studio/content/${slug}/`, path, init);
}

async function hosted(
  fixture: ContentFixture,
  slug: string,
  init: { dest?: string | null; method?: string; path?: readonly string[] } = {},
  env: Record<string, string> = STUDIO_ON,
) {
  const path = init.path ?? [];
  const request = hostedRequest(slug, path, init);
  const outcome = await hostedContentOutcome(
    request.clone(),
    slug,
    path,
    deps,
    env,
    parts(fixture),
  );
  const response = await handleHostedContent(request, slug, path, deps, env, parts(fixture));
  return { outcome, response, body: await response.text() };
}

describe("handleHostedContent: every status carries the full content header set", () => {
  it("serves a live link inside the frame, with the shared-page cache policy", async () => {
    const { fixture } = await hostedFixture();
    const { response, body, outcome } = await hosted(fixture, SLUG);
    expect(response.status).toBe(200);
    expect(outcome.guard).toBe("served");
    expectContentHeaders(response, true);
    expect(body).toContain("<!doctype html>");
    const policy = response.headers.get("content-security-policy") ?? "";
    expect(policy).toContain(`script-src ${ORIGIN}/api/studio/content/${SLUG}/assets/`);
  });

  it("sends a top-level navigation to the share page instead of rendering it", async () => {
    const { fixture } = await hostedFixture();
    for (const slug of [SLUG, OTHER_SLUG]) {
      const { response } = await hosted(fixture, slug, { dest: "document" });
      expect(response.status).toBe(303);
      expect(response.headers.get("location")).toBe(`/s/${slug}`);
      expectContentHeaders(response, true);
    }
  });

  it("refuses everything else with the same headers", async () => {
    const { fixture } = await hostedFixture();
    const rows: { init: Parameters<typeof hosted>[2]; status: number; guard: string }[] = [
      { init: { method: "POST" }, status: 405, guard: "method" },
      { init: { dest: "empty" }, status: 403, guard: "destination" },
      { init: { dest: null }, status: 403, guard: "destination" },
      { init: { dest: "font" }, status: 403, guard: "destination" },
      { init: { path: ["..", "x"] }, status: 404, guard: "path" },
      { init: { path: ["assets", "kit.js"], dest: "iframe" }, status: 403, guard: "destination" },
    ];
    for (const row of rows) {
      const { response, outcome, body } = await hosted(fixture, SLUG, row.init);
      expect(response.status).toBe(row.status);
      expect(outcome.guard).toBe(row.guard);
      expectContentHeaders(response, true);
      expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
      expect(body.endsWith("\n")).toBe(true);
    }
    const off = await hosted(fixture, SLUG, {}, STUDIO_OFF);
    expect(off.response.status).toBe(404);
    expect(off.body).toBe(`${STUDIO_COPY.notAvailable.title}\n`);
    expectContentHeaders(off.response, true);
  });

  it("answers unknown, malformed, suspended, revoked and expired links with one identical 404", async () => {
    const answers: { status: number; body: string; headers: string }[] = [];
    const record = async (fixture: ContentFixture, slug: string) => {
      const { response, body } = await hosted(fixture, slug);
      expectContentHeaders(response, true);
      answers.push({
        status: response.status,
        body,
        headers: JSON.stringify(
          [...response.headers.entries()].filter(([name]) => name !== "content-security-policy"),
        ),
      });
    };
    const unknown = await hostedFixture();
    await record(unknown.fixture, OTHER_SLUG);
    await record(unknown.fixture, "too-short");

    const suspended = await hostedFixture();
    suspended.fixture.studios.values().next().value?.suspend(SLUG, "Reported by visitors");
    await record(suspended.fixture, SLUG);

    const revoked = await hostedFixture();
    const memory = revoked.fixture.studios.values().next().value;
    const [publication] = (await memory?.store.listPublications(FIXTURE_PROJECT)) ?? [];
    expect(await memory?.store.revokePublication(publication?.id ?? "")).toBe(true);
    await record(revoked.fixture, SLUG);

    const expired = await hostedFixture();
    expired.fixture.clock.advance(8 * 86_400_000);
    await record(expired.fixture, SLUG);

    expect(answers).toHaveLength(5);
    for (const answer of answers) expect(answer).toEqual(answers[0]);
    expect(answers[0]?.status).toBe(404);
    expect(answers[0]?.body).toBe(`${CONTENT_MESSAGES.hostedMissing}\n`);
  });

  it("counts views, and answers 429 with Retry-After once the day's views are used", async () => {
    const { fixture } = await hostedFixture();
    const memory = fixture.studios.values().next().value;
    const [publication] = (await memory?.store.listPublications(FIXTURE_PROJECT)) ?? [];
    const rule = STUDIO_QUOTAS["view.publication.day"];
    await memory?.quotas.take({
      scope: "view.publication.day",
      subject: publication?.id ?? "",
      limit: rule.limit,
      windowSeconds: rule.windowSeconds,
      cost: rule.limit,
    });
    const { response, outcome } = await hosted(fixture, SLUG);
    expect(response.status).toBe(429);
    expect(outcome.guard).toBe("quota");
    expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(0);
    expectContentHeaders(response, true);
  });

  it("answers 503 with the header set when the public reader is down", async () => {
    const { fixture } = await hostedFixture();
    const broken = {
      ...parts(fixture),
      reader: () => {
        throw new Error("database down");
      },
    };
    const response = await handleHostedContent(
      hostedRequest(SLUG),
      SLUG,
      [],
      deps,
      STUDIO_ON,
      broken,
    );
    expect(response.status).toBe(503);
    expectContentHeaders(response, true);
  });
});

describe("a share link across a kit update (decideHostedRender)", () => {
  it("serves the same bytes under a new kit, re-gates new bytes and withholds what fails", async () => {
    const { fixture } = await hostedFixture();

    fixture.setCompiler(compilerWithKit("0.0.2", { bytesOfKit: "0.0.1" }));
    const same = await hosted(fixture, SLUG);
    expect(same.response.status).toBe(200);
    expect(same.outcome.guard).toBe("served");

    fixture.setCompiler(compilerWithKit("0.0.2"));
    const rechecked = await hosted(fixture, SLUG);
    expect(rechecked.response.status).toBe(200);
    expect(rechecked.outcome.guard).toBe("served_rechecked");
    expect(rechecked.body).toContain("<!doctype html>");

    fixture.setGate(refusingGate());
    const gated = await hosted(fixture, SLUG);
    expect(gated.response.status).toBe(404);
    expect(gated.outcome.guard).toBe("withheld");
    expect(gated.body).toBe(`${CONTENT_MESSAGES.hostedMissing}\n`);
    expectContentHeaders(gated.response, true);
  });

  it("withholds a new rendering whose static checks fail", async () => {
    const { fixture } = await hostedFixture();
    fixture.setCompiler(compilerWithKit("0.0.2", { extraScript: true }));
    const { response, outcome } = await hosted(fixture, SLUG);
    expect(response.status).toBe(404);
    expect(outcome.guard).toBe("withheld");
  });

  it("never serves other bytes under the same kit", async () => {
    const { fixture } = await hostedFixture();
    fixture.setCompiler(compilerWithKit("0.0.1", { cssSuffix: "body{display:none}" }));
    const { response, outcome } = await hosted(fixture, SLUG);
    expect(response.status).toBe(404);
    expect(outcome.guard).toBe("withheld");
  });
});

describe("a shared dashboard", () => {
  it("renders its chart from the publication's tables and withholds it when one is gone", async () => {
    const fixture = createContentFixture();
    const { versionId } = await fixture.addProject({
      projectId: FIXTURE_PROJECT,
      tables: [{ id: "walks", table: SAMPLE_TABLE }],
    });
    await fixture.publish({ projectId: FIXTURE_PROJECT, versionId, slug: SLUG });
    const { response, body } = await hosted(fixture, SLUG);
    expect(response.status).toBe(200);
    expect(body).toContain('data-dataset="walks">3 rows, 2 columns');

    const missing = createContentFixture();
    const second = await missing.addProject({
      projectId: FIXTURE_PROJECT,
      tables: [{ id: "walks", table: SAMPLE_TABLE, store: false }],
    });
    await missing.publish({ projectId: FIXTURE_PROJECT, versionId: second.versionId, slug: SLUG });
    const gone = await hosted(missing, SLUG);
    expect(gone.response.status).toBe(404);
    expectContentHeaders(gone.response, true);
  });
});
