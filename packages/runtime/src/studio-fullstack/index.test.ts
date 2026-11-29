import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import {
  DeployHandoffSchema,
  EnvManifestSchema,
  PREVIEW_ENV_PREFIX,
  SmokeResultSchema,
  checkEnvManifest,
  previewEnvValue,
  type EnvManifest,
  type SmokePlan,
} from "@delegate/studio";
import { codeFile } from "@delegate/studio/node";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createDeployHandoff, isFullStackReady, smokeHarnessSource } from "../server";
import { defaultTemplatesRoot, loadCodeTemplates } from "../studio-code";
import { DeployHandoffError, seededPassword } from ".";

const templates = loadCodeTemplates();
const fullstack = templates.get("next-fullstack");
if (fullstack === null) throw new Error("next-fullstack template missing");
const env: EnvManifest = fullstack.env;
const plan: SmokePlan = fullstack.smoke ?? { steps: [] };
const SECRET = previewEnvValue("AUTH_SECRET", "seed-1");

function body(request: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let text = "";
    request.on("data", (chunk: Buffer) => {
      text += chunk.toString("utf8");
    });
    request.on("end", () => {
      resolve(text);
    });
  });
}

let server: Server;
let base = "";

beforeAll(async () => {
  server = createServer((request, response) => {
    void (async () => {
      const cookies = request.headers.cookie ?? "";
      const path = request.url ?? "/";
      if (request.method === "GET" && path === "/") {
        response.writeHead(200, { "content-type": "text/html" }).end("<h1>Welcome</h1>");
        return;
      }
      if (path === "/api/health") {
        response.writeHead(200, { "content-type": "application/json" }).end('{"ok":true}');
        return;
      }
      if (path === "/api/auth/csrf") {
        response
          .writeHead(200, {
            "content-type": "application/json",
            "set-cookie": "authjs.csrf-token=t1; Path=/; HttpOnly",
          })
          .end('{"csrfToken":"t1"}');
        return;
      }
      if (path === "/api/auth/callback/credentials" && request.method === "POST") {
        const form = new URLSearchParams(await body(request));
        const ok =
          cookies.includes("authjs.csrf-token=t1") &&
          form.get("csrfToken") === "t1" &&
          form.get("email") === "seed@example.test" &&
          form.get("password") === seededPassword(SECRET, "seed");
        response
          .writeHead(302, {
            location: "/",
            ...(ok ? { "set-cookie": "authjs.session-token=s1; Path=/; HttpOnly" } : {}),
          })
          .end();
        return;
      }
      if (path === "/api/auth/session") {
        response
          .writeHead(200, { "content-type": "application/json" })
          .end(
            cookies.includes("authjs.session-token=s1")
              ? '{"user":{"email":"seed@example.test"}}'
              : "{}",
          );
        return;
      }
      if (path === "/api/checkout" && request.method === "POST") {
        response
          .writeHead(200, { "content-type": "application/json" })
          .end('{"status":"stub-success","url":"/?checkout=stub-success"}');
        return;
      }
      response.writeHead(404).end();
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("no address");
  base = `http://127.0.0.1:${String(address.port)}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve();
    });
  });
});

function runInNode(
  source: string,
  secret: string,
): Promise<{ code: number | null; stdout: string }> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      ["--input-type=module", "-e", source],
      { env: { SMOKE_BASE_URL: base, AUTH_SECRET: secret, PATH: "" }, timeout: 20_000 },
      (error, stdout) => {
        resolve({ code: error === null ? 0 : (error.code as number | null), stdout });
      },
    );
  });
}

describe("full-stack template", () => {
  it("is registered with its lockfile pinned, so full-stack builds are ready", () => {
    expect(isFullStackReady()).toBe(true);
    expect(fullstack.stack).toEqual(["auth", "database", "api", "payments"]);
    expect(fullstack.output.kind).toBe("server");
    expect(isFullStackReady(join(defaultTemplatesRoot(), "missing"))).toBe(false);
  });

  it("declares every variable it reads and reads every variable it declares", () => {
    const files = templates
      .archive("next-fullstack")
      .filter((file) => /\.tsx?$/.test(file.path))
      .map((file) => ({ path: file.path, content: Buffer.from(file.bytes).toString("utf8") }));
    expect(checkEnvManifest(env, files)).toEqual({ ok: true, issues: [] });
    expect(env.vars.map((spec) => spec.name)).toEqual([
      "AUTH_SECRET",
      "AUTH_GITHUB_ID",
      "AUTH_GITHUB_SECRET",
      "DATABASE_URL",
      "STRIPE_SECRET_KEY",
      "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY",
      "DELEGATE_DATA_URL",
      "DELEGATE_DATA_KEY",
    ]);
    expect(plan.steps.map((step) => step.kind)).toEqual(["visit", "sign-in", "api", "checkout"]);
  });

  it("refuses a secret shipped to the browser", () => {
    const issues = (content: string) =>
      checkEnvManifest(env, [{ path: "app/page.tsx", content }]).issues.map((issue) => issue.code);
    expect(issues('"use client"; process.env.STRIPE_SECRET_KEY')).toContain("secret-in-client");
    expect(issues("'use client';\nconst url = process.env.DATABASE_URL;")).toContain(
      "secret-in-client",
    );
    expect(issues('"use client"; process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY')).not.toContain(
      "secret-in-client",
    );
    expect(issues("export const key = process.env.STRIPE_SECRET_KEY;")).not.toContain(
      "secret-in-client",
    );
    const literal = ["sk", "live", "abcdefghijklmnop"].join("_");
    expect(issues(`const key = "${literal}";`)).toContain("secret-literal");
  });
});

describe("smoke harness", () => {
  it("smoke harness source runs every step and prints one SmokeResult", async () => {
    const source = smokeHarnessSource(plan);
    expect(source).not.toMatch(/require\(|import .* from "(?!node:)/);
    const out = await runInNode(source, SECRET);
    expect(out.code).toBe(0);
    const lines = out.stdout.trim().split("\n");
    expect(lines).toHaveLength(1);
    const result = SmokeResultSchema.parse(JSON.parse(lines[0] ?? ""));
    expect(result).toMatchObject({ passed: 4, failed: 0 });
    expect(result.steps.map((step) => step.ok)).toEqual([true, true, true, true]);
  });

  it("fails the sign-in step with the wrong secret and exits non-zero", async () => {
    const out = await runInNode(smokeHarnessSource(plan), "another-secret");
    expect(out.code).toBe(1);
    const result = SmokeResultSchema.parse(JSON.parse(out.stdout.trim()));
    expect(result).toMatchObject({ passed: 3, failed: 1 });
    expect(result.steps[1]).toMatchObject({ index: 1, ok: false });
  });

  it("reports a missing page as a failed visit", async () => {
    const out = await runInNode(
      smokeHarnessSource({ steps: [{ kind: "visit", path: "/nowhere", expectStatus: 200 }] }),
      SECRET,
    );
    const result = SmokeResultSchema.parse(JSON.parse(out.stdout.trim()));
    expect(result.failed).toBe(1);
    expect(result.steps[0]?.detail).toContain("404");
  });

  it("starts the server it is given, waits for it and stops it afterwards", async () => {
    const dir = mkdtempSync(join(tmpdir(), "smoke-"));
    try {
      writeFileSync(
        join(dir, "server.mjs"),
        'import { createServer } from "node:http";\nsetTimeout(() => createServer((q, r) => r.writeHead(q.url === "/api/health" ? 200 : 404).end("{}")).listen(Number(process.env.PORT), "127.0.0.1"), 300);\n',
      );
      const probe = createServer();
      await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
      const address = probe.address();
      if (address === null || typeof address === "string") throw new Error("no address");
      const port = String(address.port);
      await new Promise<void>((resolve) => {
        probe.close(() => {
          resolve();
        });
      });
      const run = (script: string) =>
        new Promise<{ code: number | null; stdout: string }>((resolve) => {
          execFile(
            process.execPath,
            [
              "--input-type=module",
              "-e",
              smokeHarnessSource(
                { steps: [{ kind: "api", method: "GET", path: "/api/health", expectStatus: 200 }] },
                { start: { cmd: "node", args: [script] }, readyMs: 3_000 },
              ),
            ],
            {
              cwd: dir,
              env: {
                PORT: port,
                SMOKE_BASE_URL: `http://127.0.0.1:${port}`,
                PATH: dirname(process.execPath),
              },
              timeout: 20_000,
            },
            (error, stdout) => {
              resolve({ code: error === null ? 0 : (error.code as number | null), stdout });
            },
          );
        });
      const passed = await run("server.mjs");
      expect(SmokeResultSchema.parse(JSON.parse(passed.stdout.trim()))).toMatchObject({
        passed: 1,
        failed: 0,
      });
      expect(passed.code).toBe(0);
      await expect(fetch(`http://127.0.0.1:${port}/api/health`)).rejects.toThrow();
      writeFileSync(join(dir, "crash.mjs"), "process.exit(3);\n");
      const crashed = await run("crash.mjs");
      expect(crashed.code).toBe(1);
      expect(SmokeResultSchema.parse(JSON.parse(crashed.stdout.trim())).steps[0]).toMatchObject({
        ok: false,
        detail: "The server did not answer within 3 seconds",
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("refuses a plan that does not parse", () => {
    expect(() =>
      smokeHarnessSource({
        steps: [{ kind: "visit", path: "javascript:alert(1)", expectStatus: 200 }],
      }),
    ).toThrow();
  });
});

describe("deploy hand-off", () => {
  const files = templates
    .archive("next-fullstack")
    .filter((file) => /\.tsx?$/.test(file.path))
    .map((file) => codeFile(file.path, Buffer.from(file.bytes).toString("utf8")));

  it("hand-off lists variable names only", () => {
    const h = createDeployHandoff({ repository: "acme/app", pullRequestUrl: null, env, files });
    expect(DeployHandoffSchema.parse(h)).toEqual(h);
    expect(h.deployUrl).toContain("https://vercel.com/new/clone");
    const url = new URL(h.deployUrl ?? "");
    expect(url.searchParams.get("repository-url")).toBe("https://github.com/acme/app");
    expect(url.searchParams.get("env")?.split(",")).toEqual(env.vars.map((spec) => spec.name));
    expect(JSON.stringify(h)).not.toMatch(/delegate-preview-only-/);
    expect(JSON.stringify(h)).not.toContain(PREVIEW_ENV_PREFIX);
    expect(h.steps.some((step) => step.includes("DELEGATE_DATA_KEY"))).toBe(true);
    expect(h.steps.some((step) => step.includes("Only if you set DATABASE_URL"))).toBe(true);
    expect(h.steps.join(" ")).not.toContain("Neon or Supabase");
  });

  it("names the pull request when there is one", () => {
    const h = createDeployHandoff({
      repository: "acme/app",
      pullRequestUrl: "https://github.com/acme/app/pull/7",
      env,
      files,
    });
    expect(h.pullRequestUrl).toBe("https://github.com/acme/app/pull/7");
    expect(h.steps[0]).toContain("https://github.com/acme/app/pull/7");
  });

  it("refuses to hand off code whose environment check fails", () => {
    const leaky = [
      ...files,
      codeFile("app/leak.tsx", '"use client"; process.env.STRIPE_SECRET_KEY'),
    ];
    expect(() =>
      createDeployHandoff({ repository: "acme/app", pullRequestUrl: null, env, files: leaky }),
    ).toThrow(DeployHandoffError);
  });

  it("builds a hand-off without variables for a project that needs none", () => {
    const h = createDeployHandoff({
      repository: "acme/site",
      pullRequestUrl: null,
      env: EnvManifestSchema.parse({ vars: [] }),
      files: [codeFile("src/App.tsx", "export function App() { return null; }\n")],
    });
    expect(new URL(h.deployUrl ?? "").searchParams.has("env")).toBe(false);
    expect(h.env).toEqual([]);
  });
});

describe("template files", () => {
  it("keep every environment read in files a model cannot write", () => {
    const writable = templates.files("next-fullstack").map((file) => file.path);
    for (const path of writable)
      expect(
        readFileSync(join(defaultTemplatesRoot(), "next-fullstack", path), "utf8"),
      ).not.toMatch(/\bprocess\s*\./);
  });
});
