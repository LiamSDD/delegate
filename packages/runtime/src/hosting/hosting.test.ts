import { createServer } from "node:net";

import type { DeployRecord, DeployTarget } from "@delegate/studio";
import { afterEach, describe, expect, it } from "vitest";

import { createLocalSandboxProvider } from "../sandbox/local";
import { deployBundle, sha1Hex } from "./bundle";
import { describeDomain, startDeploy, waitForDeploy, type DeployHistory } from "./deploy";
import { livePreviewState, startLivePreview, stopLivePreview } from "./preview";
import { createVercelClient, hostAllowlistFetch, VercelApiError } from "./vercel-api";

interface Recorded {
  method: string;
  url: URL;
  headers: Headers;
  body: string | Uint8Array | null;
}

type Route = (request: Recorded) => Response | undefined;

function recordingFetch(routes: Route[]) {
  const requests: Recorded[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    const raw = init?.body;
    const body =
      raw === undefined || raw === null
        ? null
        : typeof raw === "string"
          ? raw
          : raw instanceof Uint8Array
            ? raw
            : null;
    const request = {
      method: init?.method ?? "GET",
      url,
      headers: new Headers(init?.headers),
      body,
    };
    requests.push(request);
    for (const route of routes) {
      const response = route(request);
      if (response !== undefined) return Promise.resolve(response);
    }
    return Promise.resolve(
      Response.json({ error: { code: "not_found", message: "Not found" } }, { status: 404 }),
    );
  };
  return { requests, fetchImpl: hostAllowlistFetch(["api.vercel.com"], fetchImpl) };
}

const on =
  (method: string, pattern: RegExp, respond: (request: Recorded) => Response): Route =>
  (request) =>
    request.method === method && pattern.test(request.url.pathname) ? respond(request) : undefined;

function memoryHistory() {
  const records = new Map<string, DeployRecord>();
  let target: DeployTarget | null = null;
  let sequence = 0;
  const history: DeployHistory = {
    ensureTarget(projectId, tier) {
      target ??= {
        projectId,
        tier,
        providerProjectId: null,
        providerProjectName: null,
        autoDeploy: true,
      };
      return Promise.resolve(target);
    },
    linkTarget(projectId, providerProjectId, name) {
      target = {
        projectId,
        tier: target?.tier ?? "kit",
        providerProjectId,
        providerProjectName: name,
        autoDeploy: target?.autoDeploy ?? false,
      };
      return Promise.resolve(target);
    },
    createDeploy(input) {
      const duplicate = [...records.values()].some(
        (record) =>
          input.trigger === "auto" &&
          record.trigger === "auto" &&
          record.versionId === input.versionId,
      );
      if (duplicate) return Promise.resolve(null);
      sequence += 1;
      const now = new Date().toISOString();
      const record: DeployRecord = {
        id: `00000000-0000-4000-8000-${String(sequence).padStart(12, "0")}`,
        ...input,
        status: "uploading",
        deploymentId: null,
        url: null,
        error: null,
        createdAt: now,
        updatedAt: now,
      };
      records.set(record.id, record);
      return Promise.resolve(record);
    },
    updateDeploy(id, patch) {
      const current = records.get(id);
      if (current === undefined) return Promise.resolve(null);
      const next = { ...current, ...patch };
      records.set(id, next);
      return Promise.resolve(next);
    },
  };
  return { history, records, target: () => target };
}

const TOKEN = "vercel_test_token_abcdefghijklmnop";
const PROJECT_ID = "6f1c2b9a-4d3e-4f5a-8b7c-1234567890ab";
const VERSION_ID = "7a2d3c4b-5e6f-4a1b-9c8d-abcdefabcdef";

describe("Vercel hosting client", () => {
  it("refuses any host other than api.vercel.com before sending", async () => {
    const { requests, fetchImpl } = recordingFetch([]);
    await expect(fetchImpl("https://evil.example.com/v2/user")).rejects.toBeInstanceOf(
      VercelApiError,
    );
    await expect(fetchImpl("http://api.vercel.com/v2/user")).rejects.toBeInstanceOf(VercelApiError);
    expect(requests).toHaveLength(0);
  });

  it("validates a token with GET /v2/user and never echoes it in errors", async () => {
    const ok = recordingFetch([
      on("GET", /^\/v2\/user$/, () =>
        Response.json({
          user: { id: "user_1", name: "Sam", username: "sam", defaultTeamId: "team_1" },
        }),
      ),
      on("GET", /^\/v2\/teams\/team_1$/, () =>
        Response.json({ id: "team_1", name: "Sam's projects", slug: "sam" }),
      ),
    ]);
    const client = createVercelClient({ token: TOKEN, teamId: null, fetchImpl: ok.fetchImpl });
    expect(await client.getUser()).toEqual({
      id: "user_1",
      name: "Sam",
      username: "sam",
      defaultTeamId: "team_1",
    });
    expect((await client.getTeam("team_1")).name).toBe("Sam's projects");
    expect(ok.requests[0]?.headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
    const refused = recordingFetch([
      on("GET", /^\/v2\/user$/, () =>
        Response.json(
          { error: { code: "forbidden", message: `bad token ${TOKEN}` } },
          { status: 403 },
        ),
      ),
    ]);
    const error = await createVercelClient({
      token: TOKEN,
      teamId: null,
      fetchImpl: refused.fetchImpl,
    })
      .getUser()
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(VercelApiError);
    expect(error instanceof VercelApiError ? error.code : null).toBe("forbidden");
    expect(error instanceof Error ? error.message : "").not.toContain(TOKEN);
  });

  it("deploys: creates the project, sets env, uploads by sha, creates the deployment, polls to READY and records history", async () => {
    let polls = 0;
    const { requests, fetchImpl } = recordingFetch([
      on("GET", /^\/v9\/projects\//, () =>
        Response.json(
          { error: { code: "not_found", message: "Project not found" } },
          { status: 404 },
        ),
      ),
      on("POST", /^\/v11\/projects$/, () => Response.json({ id: "prj_1", name: "paws-6f1c2b9a" })),
      on("POST", /^\/v10\/projects\/prj_1\/env$/, () =>
        Response.json({ created: [], failed: [] }, { status: 201 }),
      ),
      on("POST", /^\/v2\/files$/, () => Response.json({ urls: [] })),
      on("POST", /^\/v13\/deployments$/, () =>
        Response.json({ id: "dpl_1", url: "paws-6f1c2b9a-abc.vercel.app", readyState: "QUEUED" }),
      ),
      on("GET", /^\/v13\/deployments\/dpl_1$/, () => {
        polls += 1;
        return Response.json({
          id: "dpl_1",
          url: "paws-6f1c2b9a-abc.vercel.app",
          readyState: polls < 2 ? "BUILDING" : "READY",
          alias: ["paws-6f1c2b9a.vercel.app"],
        });
      }),
    ]);
    const client = createVercelClient({ token: TOKEN, teamId: "team_1", fetchImpl });
    const memory = memoryHistory();
    const encoder = new TextEncoder();
    const bundle = deployBundle("static", [
      { path: "index.html", bytes: encoder.encode("<!doctype html><title>Paws</title>") },
      { path: "assets/site.css", bytes: encoder.encode("body{margin:0}") },
    ]);
    const started = await startDeploy(
      { client, history: memory.history },
      {
        projectId: PROJECT_ID,
        tier: "kit",
        projectName: "paws-6f1c2b9a",
        versionId: VERSION_ID,
        versionNumber: 3,
        trigger: "manual",
        bundle,
        env: { DELEGATE_DATA_URL: "https://data.example.com", DELEGATE_DATA_KEY: "dk_secret" },
      },
    );
    expect(started?.status).toBe("building");
    let clock = 0;
    const done = await waitForDeploy(
      {
        client,
        history: memory.history,
        sleep: (ms) => {
          clock += ms;
          return Promise.resolve();
        },
        now: () => clock,
      },
      started ??
        (() => {
          throw new Error("no deploy");
        })(),
      { pollMs: 1_000, timeoutMs: 60_000 },
    );
    expect(done).toMatchObject({
      status: "ready",
      deploymentId: "dpl_1",
      url: "https://paws-6f1c2b9a.vercel.app",
    });
    expect(memory.target()).toMatchObject({
      providerProjectId: "prj_1",
      providerProjectName: "paws-6f1c2b9a",
    });

    const created = requests.find((request) => request.url.pathname === "/v11/projects");
    expect(JSON.parse(String(created?.body))).toEqual({ name: "paws-6f1c2b9a", framework: null });
    const env = requests.find((request) => request.url.pathname === "/v10/projects/prj_1/env");
    expect(env?.url.searchParams.get("upsert")).toBe("true");
    expect(JSON.parse(String(env?.body))).toEqual([
      {
        key: "DELEGATE_DATA_URL",
        value: "https://data.example.com",
        type: "encrypted",
        target: ["production", "preview"],
      },
      {
        key: "DELEGATE_DATA_KEY",
        value: "dk_secret",
        type: "encrypted",
        target: ["production", "preview"],
      },
    ]);
    const uploads = requests.filter((request) => request.url.pathname === "/v2/files");
    expect(uploads.map((request) => request.headers.get("x-vercel-digest")).sort()).toEqual(
      bundle.files.map((file) => file.sha1).sort(),
    );
    for (const upload of uploads)
      expect(sha1Hex(upload.body instanceof Uint8Array ? upload.body : new Uint8Array())).toBe(
        upload.headers.get("x-vercel-digest"),
      );
    const deployment = requests.find((request) => request.url.pathname === "/v13/deployments");
    expect(deployment?.url.searchParams.get("teamId")).toBe("team_1");
    const body = JSON.parse(String(deployment?.body)) as Record<string, unknown>;
    expect(body).toMatchObject({
      name: "paws-6f1c2b9a",
      project: "prj_1",
      target: "production",
      projectSettings: { framework: null },
    });
    expect(body.files).toEqual(
      bundle.files.map((file) => ({
        file: file.path,
        sha: file.sha1,
        size: file.bytes.byteLength,
      })),
    );
    expect(requests.every((request) => request.url.hostname === "api.vercel.com")).toBe(true);
    expect(requests.findIndex((r) => r.url.pathname === "/v10/projects/prj_1/env")).toBeLessThan(
      requests.findIndex((r) => r.url.pathname === "/v13/deployments"),
    );
    const again = await startDeploy(
      { client, history: memory.history },
      {
        projectId: PROJECT_ID,
        tier: "kit",
        projectName: "paws-6f1c2b9a",
        versionId: VERSION_ID,
        versionNumber: 3,
        trigger: "auto",
        bundle,
        env: {},
      },
    );
    const duplicate = await startDeploy(
      { client, history: memory.history },
      {
        projectId: PROJECT_ID,
        tier: "kit",
        projectName: "paws-6f1c2b9a",
        versionId: VERSION_ID,
        versionNumber: 3,
        trigger: "auto",
        bundle,
        env: {},
      },
    );
    expect(again).not.toBeNull();
    expect(duplicate).toBeNull();
  });

  it("adds a domain with the DNS records Vercel returns, then verify updates the status", async () => {
    let verified = false;
    const { fetchImpl } = recordingFetch([
      on("POST", /^\/v10\/projects\/prj_1\/domains$/, () =>
        Response.json({
          name: "www.paws.example",
          apexName: "paws.example",
          projectId: "prj_1",
          verified: false,
          verification: [
            {
              type: "TXT",
              domain: "_vercel.paws.example",
              value: "vc-domain-verify=www.paws.example,abc",
              reason: "pending_domain_verification",
            },
          ],
        }),
      ),
      on("POST", /^\/v9\/projects\/prj_1\/domains\/www\.paws\.example\/verify$/, () => {
        verified = true;
        return Response.json({
          name: "www.paws.example",
          apexName: "paws.example",
          projectId: "prj_1",
          verified: true,
        });
      }),
      on("GET", /^\/v6\/domains\/www\.paws\.example\/config$/, () =>
        Response.json({
          misconfigured: !verified,
          configuredBy: verified ? "CNAME" : null,
          acceptedChallenges: [],
          recommendedIPv4: [{ rank: 1, value: ["76.76.21.21"] }],
          recommendedCNAME: [{ rank: 1, value: "cname.vercel-dns-017.com." }],
        }),
      ),
    ]);
    const client = createVercelClient({ token: TOKEN, teamId: null, fetchImpl });
    const added = await describeDomain(
      client,
      "prj_1",
      await client.addDomain("prj_1", "www.paws.example"),
    );
    expect(added.status).toBe("pending");
    expect(added.records).toEqual([
      {
        type: "TXT",
        name: "_vercel.paws.example",
        value: "vc-domain-verify=www.paws.example,abc",
        purpose: "verify",
      },
      { type: "CNAME", name: "www", value: "cname.vercel-dns-017.com", purpose: "route" },
    ]);
    const checked = await describeDomain(
      client,
      "prj_1",
      await client.verifyDomain("prj_1", "www.paws.example"),
    );
    expect(checked).toMatchObject({ status: "valid", verified: true, misconfigured: false });
  });
});

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      server.close(() => {
        resolve(port);
      });
    });
  });
}

describe("live preview", () => {
  const started: string[] = [];
  const provider = createLocalSandboxProvider();

  afterEach(async () => {
    for (const id of started.splice(0)) await stopLivePreview(provider, id);
  });

  it(
    "starts a server in the local sandbox, reports its URL and logs, then stops it",
    { timeout: 60_000 },
    async () => {
      const port = await freePort();
      const server = `import { createServer } from "node:http";
const port = Number(process.env.PORT);
createServer((req, res) => { res.end("hello from " + process.env.GREETING); }).listen(port, "127.0.0.1", () => {
  console.log("listening on " + port);
  console.error("warming up");
});
`;
      const result = await startLivePreview(
        provider,
        {
          files: [{ path: "server.mjs", bytes: new TextEncoder().encode(server) }],
          setup: [],
          start: { cmd: "node", args: ["server.mjs"] },
          port,
          env: { GREETING: "studio" },
          allowHosts: [],
        },
        { readyIntervalMs: 200 },
      );
      started.push(result.sandboxId);
      expect(result.status).toBe("running");
      expect(result.url).toBe(`http://localhost:${String(port)}`);
      const page = await fetch(`http://127.0.0.1:${String(port)}/`).then((response) =>
        response.text(),
      );
      expect(page).toBe("hello from studio");
      const state = await livePreviewState(provider, {
        sandboxId: result.sandboxId,
        port,
        expiresAt: new Date(Date.now() + 60_000),
        now: new Date(),
      });
      expect(state.status).toBe("running");
      expect(state.logs.map((line) => `${line.stream}:${line.text}`)).toEqual(
        expect.arrayContaining([`stdout:listening on ${String(port)}`, "stderr:warming up"]),
      );
      const expired = await livePreviewState(provider, {
        sandboxId: result.sandboxId,
        port,
        expiresAt: new Date(Date.now() - 1),
        now: new Date(),
      });
      expect(expired.status).toBe("stopped");
      await expect(fetch(`http://127.0.0.1:${String(port)}/`)).rejects.toThrow();
    },
  );

  it(
    "reports a failed preview with its logs when the server exits",
    { timeout: 60_000 },
    async () => {
      const port = await freePort();
      const result = await startLivePreview(
        provider,
        {
          files: [
            {
              path: "server.mjs",
              bytes: new TextEncoder().encode(
                'console.error("missing DATABASE_URL"); process.exit(1);\n',
              ),
            },
          ],
          setup: [],
          start: { cmd: "node", args: ["server.mjs"] },
          port,
          env: {},
          allowHosts: [],
        },
        { readyIntervalMs: 200 },
      );
      expect(result.status).toBe("failed");
      expect(result.logs.some((line) => line.text.includes("missing DATABASE_URL"))).toBe(true);
    },
  );
});
