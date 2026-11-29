import {
  EMBED_COPY,
  EmbedMetaSchema,
  FORBIDDEN_CONTENT_HEADERS,
  PUBLIC_ORIGIN_HEADERS,
  REQUIRED_CONTENT_HEADERS,
  StudioNotImplementedError,
  type BuildFile,
  type ResolvedEmbed,
} from "@delegate/studio";
import { embedOutputHash, sha256Hex } from "@delegate/studio/node";
import {
  createFakeChecker,
  createFakeCompiler,
  createFakePublishGate,
} from "@delegate/studio/testing";
import { describe, expect, it } from "vitest";

import { handleEmbedContent } from "./embeds";
import { type SiteDeps } from "./handlers";
import { type PublicReader } from "./reader";

const ORIGIN = "https://delegate-sites.example";
const EMBED = "33333333-3333-4333-8333-333333333333";
const DEPLOYED = "33333333-3333-4333-8333-333333333334";
const LISTED = ["https://shop.example.com", "https://blog.example.com"];

function file(path: string, content: string, mediaType: string): BuildFile {
  const bytes = new TextEncoder().encode(content);
  return { path, mediaType, bytes, sha256: sha256Hex(bytes) };
}

const FILES = [
  file(
    "index.html",
    '<!doctype html><title>Todos</title><script src="./assets/app.js"></script>',
    "text/html; charset=utf-8",
  ),
  file("assets/app.js", "document.title='ready'", "text/javascript; charset=utf-8"),
];

const ACTIVE: ResolvedEmbed = {
  embedId: EMBED,
  projectId: "11111111-1111-4111-8111-111111111111",
  kind: "static",
  origins: LISTED,
  outputHash: embedOutputHash(FILES),
  deploymentUrl: null,
};

interface Recorder extends PublicReader {
  reads: string[];
  views: string[];
}

function reader(embeds: ResolvedEmbed[] = [ACTIVE], files: BuildFile[] = FILES): Recorder {
  const reads: string[] = [];
  const views: string[] = [];
  return {
    reads,
    views,
    countEmbedView(input) {
      views.push(`${input.projectId}${input.path}`);
      return Promise.resolve(true);
    },
    resolve: () => Promise.resolve(null),
    access: () => Promise.resolve({ visible: true, counted: false }),
    report: () => Promise.resolve({ recorded: false, suspended: false, limited: false }),
    resolveEmbed: (id) => Promise.resolve(embeds.find((embed) => embed.embedId === id) ?? null),
    readEmbedFile(id, path) {
      reads.push(`${id}/${path}`);
      return Promise.resolve(files.find((entry) => entry.path === path) ?? null);
    },
  };
}

function deps(source: PublicReader): SiteDeps {
  return {
    reader: () => source,
    kit: () => ({
      compiler: createFakeCompiler(),
      checker: createFakeChecker(),
      gate: createFakePublishGate(),
    }),
  };
}

function request(path: string, headers: Record<string, string> = {}, method = "GET"): Request {
  return new Request(`${ORIGIN}${path}`, { headers, method });
}

const framed = { "sec-fetch-dest": "iframe" };

describe("handleEmbedContent", () => {
  it("counts a view of the embed's page, not of its assets or a HEAD request", async () => {
    const source = reader();
    await handleEmbedContent(request(`/e/${EMBED}/`, framed), EMBED, undefined, deps(source));
    await handleEmbedContent(
      request(`/e/${EMBED}/`, framed, "HEAD"),
      EMBED,
      undefined,
      deps(source),
    );
    expect(source.views).toEqual([`${ACTIVE.projectId}/`]);
  });

  it("serves an active static embed into a frame with the isolation headers and its origin list", async () => {
    const response = await handleEmbedContent(
      request(`/e/${EMBED}/`, framed),
      EMBED,
      undefined,
      deps(reader()),
    );
    expect(response.status).toBe(200);
    for (const name of REQUIRED_CONTENT_HEADERS)
      expect(response.headers.get(name), name).not.toBeNull();
    for (const name of FORBIDDEN_CONTENT_HEADERS)
      expect(response.headers.get(name), name).toBeNull();
    for (const [name, value] of Object.entries(PUBLIC_ORIGIN_HEADERS))
      expect(response.headers.get(name), name).toBe(value);
    expect(response.headers.get("cache-control")).toBe("public, max-age=0, s-maxage=60");
    const csp = response.headers.get("content-security-policy") ?? "";
    expect(csp).toContain(`frame-ancestors ${LISTED.join(" ")}`);
    expect(csp).not.toContain("'self'");
    expect(csp).toContain(`script-src ${ORIGIN}/e/${EMBED}/assets/`);
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(await response.text()).toBe(new TextDecoder().decode(FILES[0]?.bytes));
  });

  it("serves an asset only as a script or style, and HEAD without a body", async () => {
    const asset = await handleEmbedContent(
      request(`/e/${EMBED}/assets/app.js`, { "sec-fetch-dest": "script" }),
      EMBED,
      ["assets", "app.js"],
      deps(reader()),
    );
    expect(asset.status).toBe(200);
    expect(asset.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    const head = await handleEmbedContent(
      request(`/e/${EMBED}/`, framed, "HEAD"),
      EMBED,
      undefined,
      deps(reader()),
    );
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
    const asDocument = await handleEmbedContent(
      request(`/e/${EMBED}/assets/app.js`, framed),
      EMBED,
      ["assets", "app.js"],
      deps(reader()),
    );
    expect(asDocument.status).toBe(403);
  });

  it("refuses a request that is not framed", async () => {
    const bare = await handleEmbedContent(
      request(`/e/${EMBED}/`),
      EMBED,
      undefined,
      deps(reader()),
    );
    expect(bare.status).toBe(403);
    const top = await handleEmbedContent(
      request(`/e/${EMBED}/`, { "sec-fetch-dest": "document" }),
      EMBED,
      undefined,
      deps(reader()),
    );
    expect(top.status).toBe(403);
    expect(top.headers.get("content-security-policy")).toBeNull();
  });

  it("answers 404 with the removal copy and no caching for unknown, revoked and malformed ids", async () => {
    for (const id of ["33333333-3333-4333-8333-000000000000", "not-a-uuid", "../x"]) {
      const response = await handleEmbedContent(
        request(`/e/${id}/`, framed),
        id,
        undefined,
        deps(reader()),
      );
      expect(response.status, id).toBe(404);
      expect(await response.text()).toBe(EMBED_COPY.revoked);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("refuses path traversal", async () => {
    for (const path of [
      ["..", "..", "etc", "passwd"],
      ["%2e%2e", ""],
      ["assets", "..", "index.html"],
    ]) {
      const response = await handleEmbedContent(
        request(`/e/${EMBED}/${path.join("/")}`, framed),
        EMBED,
        path,
        deps(reader()),
      );
      expect(response.status, path.join("/")).toBe(404);
    }
  });

  it("never serves or proxies a deployment embed", async () => {
    const source = reader([
      {
        ...ACTIVE,
        embedId: DEPLOYED,
        kind: "deployment",
        outputHash: null,
        deploymentUrl: "https://app.example.com/",
      },
    ]);
    const response = await handleEmbedContent(
      request(`/e/${DEPLOYED}/`, framed),
      DEPLOYED,
      undefined,
      deps(source),
    );
    expect(response.status).toBe(404);
    expect(await response.text()).toBe(EMBED_COPY.revoked);
    expect(source.reads).toEqual([]);
  });

  it("withholds a stored file whose bytes do not match its digest", async () => {
    const forged = [{ ...FILES[0], sha256: "a".repeat(64) } as BuildFile];
    const response = await handleEmbedContent(
      request(`/e/${EMBED}/`, framed),
      EMBED,
      undefined,
      deps(reader([ACTIVE], forged)),
    );
    expect(response.status).toBe(404);
  });

  it("refuses other methods and says when it is not configured", async () => {
    const post = await handleEmbedContent(
      request(`/e/${EMBED}/`, framed, "POST"),
      EMBED,
      undefined,
      deps(reader()),
    );
    expect(post.status).toBe(405);
    const unconfigured: SiteDeps = {
      reader: () => {
        throw new StudioNotImplementedError("reader");
      },
      kit: deps(reader()).kit,
    };
    const response = await handleEmbedContent(
      request(`/e/${EMBED}/`, framed),
      EMBED,
      undefined,
      unconfigured,
    );
    expect(response.status).toBe(503);
  });
});

describe("GET /e/<id>/meta.json", () => {
  const meta = (
    id: string,
    source: PublicReader,
    headers: Record<string, string> = {},
    method = "GET",
  ) =>
    handleEmbedContent(
      request(`/e/${id}/meta.json`, headers, method),
      id,
      ["meta.json"],
      deps(source),
    );

  it("describes an active static embed to the loader from any site, cached for 60 s at most", async () => {
    const source = reader();
    const response = await meta(EMBED, source, {
      "sec-fetch-dest": "empty",
      "sec-fetch-mode": "cors",
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("public, max-age=0, s-maxage=60");
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("cross-origin-resource-policy")).toBe("cross-origin");
    for (const [name, value] of Object.entries(PUBLIC_ORIGIN_HEADERS))
      expect(response.headers.get(name), name).toBe(value);
    const body: unknown = await response.json();
    expect(EmbedMetaSchema.parse(body)).toEqual({
      kind: "static",
      src: `${ORIGIN}/e/${EMBED}/`,
      origins: LISTED,
    });
    expect(source.reads).toEqual([]);
  });

  it("gives a deployment embed's own address and contains no content", async () => {
    const source = reader([
      {
        ...ACTIVE,
        embedId: DEPLOYED,
        kind: "deployment",
        outputHash: null,
        deploymentUrl: "https://app.example.com/widget",
      },
    ]);
    const response = await meta(DEPLOYED, source);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      kind: "deployment",
      src: "https://app.example.com/widget",
      origins: LISTED,
    });
    expect(source.reads).toEqual([]);
  });

  it("answers 404 without caching for unknown, inactive and malformed ids, still readable cross-origin", async () => {
    for (const id of ["33333333-3333-4333-8333-000000000000", "not-a-uuid"]) {
      const response = await meta(id, reader());
      expect(response.status, id).toBe(404);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("access-control-allow-origin")).toBe("*");
      expect(await response.json()).toEqual({ error: "not_available" });
    }
  });

  it("answers HEAD without a body and refuses other methods", async () => {
    const head = await meta(EMBED, reader(), {}, "HEAD");
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
    const post = await meta(EMBED, reader(), {}, "POST");
    expect(post.status).toBe(405);
  });

  it("is reserved: a build file at the same path is never served there", async () => {
    const shadow = file("meta.json", '{"secret":true}', "application/json");
    const source = reader([ACTIVE], [...FILES, shadow]);
    const response = await meta(EMBED, source, framed);
    expect(await response.json()).not.toHaveProperty("secret");
    expect(source.reads).toEqual([]);
  });
});
