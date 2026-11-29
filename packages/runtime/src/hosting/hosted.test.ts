import type { BuildFile } from "@delegate/studio";
import { sha256Hex } from "@delegate/studio/node";
import { describe, expect, it } from "vitest";

import { scanHostedFiles } from "../studio-public";
import { sha1Hex } from "./bundle";
import {
  HOSTED_BADGE_PATH,
  deployHostedApp,
  hostedBundle,
  provisionHostedProject,
  suspendHostedProject,
  transferSignature,
  verifyTransferSignature,
} from "./hosted";
import { createVercelClient, hostAllowlistFetch } from "./vercel-api";

interface Recorded {
  method: string;
  url: URL;
  body: string | Uint8Array | null;
}

function recording(respond: (request: Recorded) => Response | undefined) {
  const requests: Recorded[] = [];
  const inner: typeof fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    const raw = init?.body;
    const body = typeof raw === "string" ? raw : raw instanceof Uint8Array ? raw : null;
    const request = { method: init?.method ?? "GET", url, body };
    requests.push(request);
    return Promise.resolve(
      respond(request) ??
        Response.json({ error: { code: "not_found", message: "Not found" } }, { status: 404 }),
    );
  };
  return {
    requests,
    client: createVercelClient({
      token: "hosting_token_abcdefghijklmnopqrstuvwxyz",
      teamId: "team_h",
      fetchImpl: hostAllowlistFetch(["api.vercel.com"], inner),
    }),
  };
}

function file(path: string, mediaType: string, text: string): BuildFile {
  const bytes = new TextEncoder().encode(text);
  return { path, mediaType, bytes, sha256: sha256Hex(bytes) };
}

const SITE = [
  file(
    "index.html",
    "text/html; charset=utf-8",
    '<!doctype html><html><head><title>Todos</title><link rel="stylesheet" href="assets/site.css"></head><body><h1>Todos</h1><script type="module" src="assets/app.js"></script></body></html>',
  ),
  file("assets/site.css", "text/css; charset=utf-8", "h1{color:#123}"),
  file("assets/app.js", "text/javascript; charset=utf-8", "console.log(1);"),
];

const OPTIONS = {
  reportUrl: "https://trydelegate.app/hosted/7b0a8c1e-1f7c-4d8f-9a55-0a4a1c2b3d4e/report",
  homeUrl: "https://trydelegate.app",
  connectOrigins: ["https://trydelegate.app"],
  beaconUrl: "https://trydelegate.app/api/analytics/v1/7b0a8c1e-1f7c-4d8f-9a55-0a4a1c2b3d4e",
};

const instant = { sleep: () => Promise.resolve(), now: () => 0, pollMs: 1, timeoutMs: 10 };

describe("one-click hosting on the Delegate hosting account", () => {
  it("passes the scan, names the project dlg- with a suffix on conflict, clears env, uploads and goes live", async () => {
    expect(scanHostedFiles(SITE).verdict).toBe("publish");
    let polled = 0;
    const fake = recording((request) => {
      const path = request.url.pathname;
      if (request.method === "GET" && path === "/v9/projects/dlg-todos")
        return Response.json({ id: "prj_other", name: "dlg-todos" });
      if (request.method === "POST" && path === "/v11/projects")
        return Response.json({ id: "prj_new", name: "dlg-todos-k3x9" });
      if (request.method === "POST" && path === "/v10/projects/prj_new/domains")
        return Response.json({
          name: "dlg-todos-k3x9.vercel.app",
          apexName: "vercel.app",
          verified: true,
        });
      if (request.method === "GET" && path === "/v10/projects/prj_new/env")
        return Response.json({
          envs: [
            { id: "env_1", key: "STRIPE_SECRET_KEY" },
            { id: "env_2", key: "DELEGATE_DATA_KEY" },
          ],
        });
      if (request.method === "DELETE" && path.startsWith("/v9/projects/prj_new/env/"))
        return new Response(null, { status: 204 });
      if (request.method === "POST" && path === "/v2/files") return Response.json({});
      if (request.method === "POST" && path === "/v13/deployments")
        return Response.json({
          id: "dpl_1",
          url: "dlg-todos-k3x9-abc.vercel.app",
          readyState: "BUILDING",
        });
      if (request.method === "GET" && path === "/v13/deployments/dpl_1") {
        polled += 1;
        return Response.json({
          id: "dpl_1",
          url: "dlg-todos-k3x9-abc.vercel.app",
          readyState: "READY",
        });
      }
      return undefined;
    });
    const reserved: string[] = [];
    const project = await provisionHostedProject(fake.client, {
      projectName: "Todos",
      reserve: (name) => {
        reserved.push(name);
        return Promise.resolve(true);
      },
      suffix: () => "k3x9",
    });
    expect(project).toEqual({ id: "prj_new", name: "dlg-todos-k3x9" });
    expect(reserved).toEqual(["dlg-todos", "dlg-todos-k3x9"]);
    const bundle = hostedBundle(SITE, OPTIONS);
    const outcome = await deployHostedApp(fake.client, { project, bundle, meta: {} }, instant);
    expect(outcome).toEqual({
      deploymentId: "dpl_1",
      status: "ready",
      url: "https://dlg-todos-k3x9.vercel.app",
      error: null,
    });
    expect(polled).toBe(1);
    const created = fake.requests.find((r) => r.url.pathname === "/v11/projects");
    expect(JSON.parse(String(created?.body))).toEqual({ name: "dlg-todos-k3x9", framework: null });
    expect(fake.requests.some((r) => r.method === "POST" && r.url.pathname.endsWith("/env"))).toBe(
      false,
    );
    expect(
      fake.requests
        .filter((r) => r.method === "DELETE")
        .map((r) => r.url.pathname)
        .sort(),
    ).toEqual(["/v9/projects/prj_new/env/env_1", "/v9/projects/prj_new/env/env_2"]);
    expect(fake.requests.every((r) => r.url.searchParams.get("teamId") === "team_h")).toBe(true);
    const uploads = fake.requests.filter((r) => r.url.pathname === "/v2/files");
    expect(uploads).toHaveLength(bundle.files.length);
    const deploy = fake.requests.find((r) => r.url.pathname === "/v13/deployments");
    const body = JSON.parse(String(deploy?.body)) as { target: string; files: { file: string }[] };
    expect(body.target).toBe("production");
    expect(body.files.map((entry) => entry.file).sort()).toEqual(
      [
        "_delegate/badge.css",
        "_delegate/beacon.js",
        "assets/app.js",
        "assets/site.css",
        "index.html",
        "vercel.json",
      ].sort(),
    );
    const text = (path: string) =>
      new TextDecoder().decode(bundle.files.find((entry) => entry.path === path)?.bytes);
    const html = text("index.html");
    expect(html).toContain(`href="/${HOSTED_BADGE_PATH}"`);
    expect(html).toContain("Made with Delegate");
    expect(html).toContain('<script src="/_delegate/beacon.js" defer></script></head>');
    expect(text("_delegate/beacon.js")).toContain(JSON.stringify(OPTIONS.beaconUrl));
    expect(text("_delegate/beacon.js")).not.toContain("cookie");
    expect(html).toContain(`href="${OPTIONS.reportUrl}"`);
    const config = JSON.parse(text("vercel.json")) as {
      headers: { headers: { key: string; value: string }[] }[];
    };
    const headers = Object.fromEntries(
      (config.headers[0]?.headers ?? []).map((entry) => [entry.key, entry.value]),
    );
    expect(headers["Content-Security-Policy"]).toContain(
      "connect-src 'self' https://trydelegate.app",
    );
    expect(headers["Content-Security-Policy"]).toContain("form-action 'self'");
    expect(headers["Content-Security-Policy"]).toContain(
      "img-src 'self' data: https://trydelegate.app",
    );
    expect(headers["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
    expect(headers["X-Content-Type-Options"]).toBe("nosniff");
    expect(headers).not.toHaveProperty("X-Robots-Tag");
    const uploaded = uploads
      .map((r) => r.body)
      .filter((b): b is Uint8Array => b instanceof Uint8Array);
    expect(uploaded.map((bytes) => sha1Hex(bytes)).sort()).toEqual(
      bundle.files.map((entry) => entry.sha1).sort(),
    );
  });

  it("gives every hosted page a canonical address and adds a sitemap and robots.txt", () => {
    const pages = [
      ...SITE,
      file(
        "about/index.html",
        "text/html; charset=utf-8",
        "<!doctype html><html><head><title>About</title></head><body><h1>About</h1></body></html>",
      ),
      file(
        "404.html",
        "text/html; charset=utf-8",
        "<!doctype html><html><head><title>Not found</title></head><body></body></html>",
      ),
    ];
    const bundle = hostedBundle(pages, { ...OPTIONS, siteUrl: "https://dlg-todos.vercel.app" });
    const text = (path: string) => {
      const found = bundle.files.find((entry) => entry.path === path);
      return found === undefined ? null : new TextDecoder().decode(found.bytes);
    };
    expect(text("index.html")).toContain(
      '<link rel="canonical" href="https://dlg-todos.vercel.app/"><meta property="og:url" content="https://dlg-todos.vercel.app/">',
    );
    expect(text("about/index.html")).toContain(
      '<link rel="canonical" href="https://dlg-todos.vercel.app/about/">',
    );
    expect(text("404.html")).not.toContain("canonical");
    expect(text("sitemap.xml")).toBe(
      '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>https://dlg-todos.vercel.app/</loc></url>\n  <url><loc>https://dlg-todos.vercel.app/about/</loc></url>\n</urlset>\n',
    );
    expect(text("robots.txt")).toBe(
      "User-agent: *\nAllow: /\nDisallow: /_delegate/\n\nSitemap: https://dlg-todos.vercel.app/sitemap.xml\n",
    );
    const own = hostedBundle(
      [...SITE, file("robots.txt", "text/plain; charset=utf-8", "User-agent: *\nDisallow: /\n")],
      { ...OPTIONS, siteUrl: "https://dlg-todos.vercel.app" },
    );
    const robots = own.files.find((entry) => entry.path === "robots.txt");
    expect(new TextDecoder().decode(robots?.bytes)).toBe("User-agent: *\nDisallow: /\n");
    expect(hostedBundle(SITE, OPTIONS).files.some((entry) => entry.path === "sitemap.xml")).toBe(
      false,
    );
  });

  it("blocks brand impersonation, remote scripts and password fields in the scan", () => {
    const lure = file(
      "index.html",
      "text/html; charset=utf-8",
      "<!doctype html><h1>PayPal account suspended</h1><p>Verify your PayPal account now to restore access.</p>",
    );
    expect(scanHostedFiles([lure]).findings.map((f) => f.rule)).toContain("brand-impersonation");
    const remote = file(
      "index.html",
      "text/html; charset=utf-8",
      '<!doctype html><script src="https://cdn.example.com/x.js"></script>',
    );
    expect(scanHostedFiles([remote]).verdict).toBe("blocked");
    const password = file(
      "index.html",
      "text/html; charset=utf-8",
      '<!doctype html><form><input type="password" name="pw"></form>',
    );
    expect(scanHostedFiles([password]).findings.map((f) => f.rule)).toContain("credential-input");
  });

  it("allows a password field only for the app's own Delegate sign-in", () => {
    const own = "/api/data/v1/0b6c9a55-2f0e-4f0d-8c1a-7e9d3b2a1f00";
    const signIn = file(
      "index.html",
      "text/html; charset=utf-8",
      `<!doctype html><form><input type="password" name="pw"></form><p>Sign in</p><a href="https://trydelegate.app${own}/auth/signin">x</a>`,
    );
    expect(
      scanHostedFiles([signIn], { ownAuthPath: own }).findings.map((f) => f.rule),
    ).not.toContain("credential-input");
    expect(
      scanHostedFiles([signIn], { ownAuthPath: "/api/data/v1/another-project" }).findings.map(
        (f) => f.rule,
      ),
    ).toContain("credential-input");
    const lure = file(
      "index.html",
      "text/html; charset=utf-8",
      `<!doctype html><h1>PayPal account verify your login</h1><form><input type="password"></form><a href="${own}/auth/signin">x</a>`,
    );
    expect(scanHostedFiles([lure], { ownAuthPath: own }).verdict).toBe("blocked");
  });

  it("suspends by removing every production alias through the API", async () => {
    const fake = recording((request) => {
      if (request.method === "GET" && request.url.pathname === "/v9/projects/prj_new/domains")
        return Response.json({
          domains: [
            { name: "dlg-todos.vercel.app", apexName: "vercel.app", verified: true },
            { name: "todos.example.com", apexName: "example.com", verified: true },
          ],
        });
      if (request.method === "DELETE") return new Response(null, { status: 204 });
      return undefined;
    });
    expect(await suspendHostedProject(fake.client, "prj_new")).toEqual([
      "dlg-todos.vercel.app",
      "todos.example.com",
    ]);
    expect(fake.requests.filter((r) => r.method === "DELETE").map((r) => r.url.pathname)).toEqual([
      "/v9/projects/prj_new/domains/dlg-todos.vercel.app",
      "/v9/projects/prj_new/domains/todos.example.com",
    ]);
  });

  it("asks Vercel for a transfer request with a signed callback and verifies the signature", async () => {
    const fake = recording((request) =>
      request.method === "POST" && request.url.pathname === "/projects/prj_new/transfer-request"
        ? Response.json({ code: "f99cc49a-602e-4786-a748-762dfb205880" })
        : undefined,
    );
    const code = await fake.client.createTransferRequest("prj_new", {
      callbackUrl: "https://trydelegate.app/api/hooks/hosting/transfer?app=a",
      callbackSecret: "s".repeat(64),
    });
    expect(code).toBe("f99cc49a-602e-4786-a748-762dfb205880");
    const sent = fake.requests[0];
    expect(sent?.url.searchParams.get("teamId")).toBe("team_h");
    expect(JSON.parse(String(sent?.body))).toEqual({
      callbackUrl: "https://trydelegate.app/api/hooks/hosting/transfer?app=a",
      callbackSecret: "s".repeat(64),
    });
    const payload = JSON.stringify({ projectId: "prj_new" });
    const signature = transferSignature("s".repeat(64), payload);
    expect(verifyTransferSignature("s".repeat(64), payload, signature)).toBe(true);
    expect(verifyTransferSignature("s".repeat(64), payload, `sha256=${signature}`)).toBe(true);
    expect(verifyTransferSignature("t".repeat(64), payload, signature)).toBe(false);
    expect(verifyTransferSignature("s".repeat(64), `${payload} `, signature)).toBe(false);
    expect(verifyTransferSignature("s".repeat(64), payload, null)).toBe(false);
  });
});
