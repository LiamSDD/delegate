import {
  type Agent,
  AgentSchema,
  type Artifact,
  CreateEmbedRequestSchema,
  CreateRunRequestSchema,
  CreateStudioProjectRequestSchema,
  type EmbedResource,
  EmbedResourceSchema,
  IDEMPOTENCY_KEY_HEADER,
  REQUEST_ID_HEADER,
  type Run,
  type RunEvent,
  RunAgentRequestSchema,
  RunSchema,
  type StudioProject,
  StudioProjectSchema,
} from "@delegate/sdk";

import type { CliFiles, CliIo } from "./io";

export const FAKE_ORIGIN = "https://delegate.example";
export const FAKE_TOKEN = `dlg_${"t".repeat(43)}`;
export const FAKE_EMBED_ORIGIN = "https://embed.delegate.example";

export interface RecordedRequest {
  method: string;
  path: string;
  query: Record<string, string>;
  headers: Record<string, string>;
  body: unknown;
}

interface EventStream {
  push(event: RunEvent): void;
  end(): void;
}

export interface FakeApi {
  fetch: typeof fetch;
  requests: RecordedRequest[];
  runs: Map<string, Run>;
  events: Map<string, RunEvent[]>;
  artifacts: Map<string, Artifact>;
  agents: Map<string, Agent>;
  onAgentRun: ((run: Run) => void) | null;
  token: string;
  failNext: { status: number; code: string; message: string; headers?: Record<string, string> }[];
  offline: boolean;
  onStream: ((runId: string, stream: EventStream) => void) | null;
  onRunPoll: ((run: Run) => void) | null;
  projects: Map<string, StudioProject>;
  embeds: Map<string, EmbedResource>;
  addProject(overrides?: Partial<StudioProject>): StudioProject;
  setProject(projectId: string, changes: Partial<StudioProject>): StudioProject;
  addRun(overrides?: Partial<Run>): Run;
  addAgent(overrides?: Partial<Agent>): Agent;
  setRun(runId: string, changes: Partial<Run>): Run;
  emit(runId: string, type: string, payload: Record<string, unknown>, stepId?: string): RunEvent;
}

function envelope(
  status: number,
  code: string,
  message: string,
  headers: Record<string, string> = {},
  issues?: string[],
): Response {
  const requestId = "req_test";
  return Response.json(
    { error: { code, message, requestId, ...(issues === undefined ? {} : { issues }) } },
    { status, headers: { [REQUEST_ID_HEADER]: requestId, ...headers } },
  );
}

function frame(event: RunEvent): string {
  return `id: ${event.seq}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

let counter = 0;

function nextId(): string {
  counter += 1;
  return `00000000-0000-4000-8000-${String(counter).padStart(12, "0")}`;
}

export function createFakeApi(): FakeApi {
  const encoder = new TextEncoder();
  const keys = new Map<string, string>();
  const api: FakeApi = {
    requests: [],
    runs: new Map(),
    events: new Map(),
    artifacts: new Map(),
    agents: new Map(),
    onAgentRun: null,
    token: FAKE_TOKEN,
    failNext: [],
    offline: false,
    onStream: null,
    onRunPoll: null,
    projects: new Map(),
    embeds: new Map(),
    addProject(overrides = {}) {
      const id = overrides.id ?? nextId();
      const project = StudioProjectSchema.parse({
        id,
        tier: "kit",
        name: "Paws of Leeds",
        templateId: null,
        archetype: "landing",
        headVersionId: null,
        activeRunId: null,
        head: null,
        createdAt: "2026-11-25T12:00:00.000Z",
        expiresAt: null,
        studioUrl: `${FAKE_ORIGIN}/studio/${id}`,
        ...overrides,
      });
      api.projects.set(id, project);
      return project;
    },
    setProject(projectId, changes) {
      const current = api.projects.get(projectId);
      if (current === undefined) throw new Error(`no project ${projectId}`);
      const next = StudioProjectSchema.parse({ ...current, ...changes });
      api.projects.set(projectId, next);
      return next;
    },
    addRun(overrides = {}) {
      const id = overrides.id ?? nextId();
      const run = RunSchema.parse({
        id,
        mission: "repo-xray",
        status: "planning",
        terminal: false,
        createdAt: "2026-11-25T12:00:00.000Z",
        finishedAt: null,
        totals: { inputTokens: 0, outputTokens: 0, costMicroUsd: 0, toolCalls: 0 },
        pendingPlan: null,
        pendingApprovals: [],
        steps: [],
        artifacts: [],
        deliverable: null,
        summary: null,
        error: null,
        target: "vercel/next.js",
        execution: "live",
        startedAt: null,
        webUrl: `${FAKE_ORIGIN}/runs/${id}`,
        ...overrides,
      });
      api.runs.set(id, run);
      api.events.set(id, api.events.get(id) ?? []);
      return run;
    },
    addAgent(overrides = {}) {
      const id = overrides.id ?? nextId();
      const slug = overrides.slug ?? "helper";
      const name = overrides.name ?? "Helper";
      const agent = AgentSchema.parse({
        id,
        slug,
        name,
        description: "",
        version: 1,
        specHash: "a".repeat(64),
        spec: {
          name,
          slug,
          description: overrides.description ?? "",
          instructions: "Answer briefly.",
          roles: { main: "worker" },
          tools: [],
          knowledge: [],
          triggers: [{ kind: "manual" }],
          evals: [],
          approvals: { sideEffects: "ask" },
          version: 1,
        },
        webhook: { enabled: false, tokenPrefix: null },
        createdAt: "2026-11-25T12:00:00.000Z",
        updatedAt: "2026-11-25T12:00:00.000Z",
        webUrl: `${FAKE_ORIGIN}/agents/${id}/edit`,
        ...overrides,
      });
      api.agents.set(id, agent);
      return agent;
    },
    setRun(runId, changes) {
      const current = api.runs.get(runId);
      if (current === undefined) throw new Error(`no run ${runId}`);
      const next = RunSchema.parse({ ...current, ...changes });
      api.runs.set(runId, next);
      return next;
    },
    emit(runId, type, payload, stepId) {
      const log = api.events.get(runId) ?? [];
      const event: RunEvent = {
        runId,
        seq: log.length + 1,
        at: new Date(Date.UTC(2026, 10, 25, 12, 0, log.length)).toISOString(),
        type,
        payload,
        ...(stepId === undefined ? {} : { stepId }),
      };
      log.push(event);
      api.events.set(runId, log);
      return event;
    },
    fetch: async (input, init) => {
      if (api.offline) throw new TypeError("fetch failed");
      const url = new URL(
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
      );
      const headers = Object.fromEntries(new Headers(init?.headers).entries());
      const method = (init?.method ?? "GET").toUpperCase();
      const text = typeof init?.body === "string" ? init.body : "";
      const body: unknown = text === "" ? undefined : JSON.parse(text);
      const path = url.pathname.replace(/^\/api\/v1/, "");
      api.requests.push({
        method,
        path,
        query: Object.fromEntries(url.searchParams.entries()),
        headers,
        body,
      });
      await Promise.resolve();
      if (headers.authorization !== `Bearer ${api.token}`)
        return envelope(401, "unauthorized", "The API token is missing, invalid or revoked.");
      const failure = api.failNext.shift();
      if (failure !== undefined)
        return envelope(failure.status, failure.code, failure.message, failure.headers);
      const route = `${method} ${path}`;
      if (route === "POST /runs") {
        const parsed = CreateRunRequestSchema.safeParse(body);
        if (!parsed.success)
          return envelope(
            400,
            "invalid_request",
            "The body does not match the v1 contract.",
            {},
            parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`),
          );
        const key = headers[IDEMPOTENCY_KEY_HEADER.toLowerCase()] ?? "";
        const run =
          api.runs.get(keys.get(key) ?? "") ??
          api.addRun({
            mission: parsed.data.missionId,
            target: parsed.data.input.url ?? parsed.data.input.goal ?? null,
          });
        keys.set(key, run.id);
        return Response.json(run, { status: 201 });
      }
      if (route === "GET /agents") return Response.json({ data: [...api.agents.values()] });
      const agentRun = /^\/agents\/([^/]+)\/runs$/.exec(path);
      if (method === "POST" && agentRun !== null) {
        const ref = decodeURIComponent(agentRun[1] ?? "");
        const agent = [...api.agents.values()].find(
          (candidate) => candidate.id === ref || candidate.slug === ref,
        );
        if (agent === undefined)
          return envelope(404, "not_found", "No agent with that id or slug is visible here.");
        const parsed = RunAgentRequestSchema.safeParse(body);
        if (!parsed.success) return envelope(400, "invalid_request", "The message is not valid.");
        const run = api.addRun({ mission: "custom-agent", target: null });
        api.onAgentRun?.(run);
        return Response.json(api.runs.get(run.id), { status: 201 });
      }
      if (route === "GET /runs") {
        const limit = Number(url.searchParams.get("limit") ?? "20");
        const all = [...api.runs.values()].filter(
          (run) =>
            url.searchParams.get("status") === null ||
            run.status === url.searchParams.get("status"),
        );
        const start = Number(url.searchParams.get("cursor") ?? "0");
        const page = all.slice(start, start + limit);
        return Response.json({
          data: page.map((run) => ({
            id: run.id,
            mission: run.mission,
            target: run.target,
            status: run.status,
            execution: run.execution,
            createdAt: run.createdAt,
            startedAt: run.startedAt,
            finishedAt: run.finishedAt,
            webUrl: run.webUrl,
          })),
          nextCursor: start + limit < all.length ? String(start + limit) : null,
        });
      }
      if (route === "POST /studio/projects") {
        const parsed = CreateStudioProjectRequestSchema.safeParse(body);
        if (!parsed.success)
          return envelope(400, "invalid_request", "The body does not match the v1 contract.");
        const projectId = nextId();
        const run = api.addRun({ mission: "studio", target: projectId, status: "running" });
        const project = api.addProject({
          id: projectId,
          tier: parsed.data.tier,
          name: parsed.data.prompt.slice(0, 60),
          templateId: parsed.data.tier === "code" ? (parsed.data.templateId ?? "vite-react") : null,
          archetype: parsed.data.tier === "code" ? null : "landing",
          activeRunId: run.id,
        });
        return Response.json(
          {
            projectId: project.id,
            runId: run.id,
            tier: project.tier,
            studioUrl: project.studioUrl,
            runUrl: run.webUrl,
          },
          { status: 202 },
        );
      }
      const activation = /^\/embeds\/([^/]+)\/activation$/.exec(path);
      if (activation !== null && method === "POST") {
        const embed = api.embeds.get(activation[1] ?? "");
        if (embed === undefined)
          return envelope(404, "not_found", "No embed with that id is visible to this token.");
        const runId = nextId();
        const updated = EmbedResourceSchema.parse({
          ...embed,
          activation: {
            runId,
            versionId: embed.versionId ?? nextId(),
            state: "scanning",
            error: null,
            approval: null,
          },
          runId,
        });
        api.embeds.set(embed.id, updated);
        return Response.json(updated, { status: 202 });
      }
      const studio = /^\/studio\/projects\/([^/]+)(\/.*)?$/.exec(path);
      if (studio !== null) {
        const project = api.projects.get(studio[1] ?? "");
        if (project === undefined)
          return envelope(
            404,
            "not_found",
            "No Studio project with that id is visible to this token.",
          );
        const rest = studio[2] ?? "";
        if (method === "GET" && rest === "") return Response.json(project);
        if (method === "POST" && rest === "/embeds") {
          const parsed = CreateEmbedRequestSchema.safeParse(body);
          if (!parsed.success)
            return envelope(400, "invalid_request", "The body does not match the v1 contract.");
          const id = nextId();
          const deployment = parsed.data.deploymentUrl !== undefined;
          const embed = EmbedResourceSchema.parse({
            id,
            projectId: project.id,
            kind: deployment ? "deployment" : "static",
            versionId: deployment
              ? null
              : (parsed.data.versionId ?? project.headVersionId ?? nextId()),
            deploymentUrl: parsed.data.deploymentUrl ?? null,
            origins: parsed.data.origins,
            status: deployment ? "active" : "pending",
            outputHash: null,
            createdAt: "2026-11-25T12:00:00.000Z",
            updatedAt: "2026-11-25T12:00:00.000Z",
            snippet: `<script src="${FAKE_EMBED_ORIGIN}/embed.js" data-embed="${id}" async></script>`,
            url: deployment ? (parsed.data.deploymentUrl ?? null) : null,
            activation: null,
            studioUrl: project.studioUrl,
          });
          api.embeds.set(id, embed);
          return Response.json(embed, { status: 201 });
        }
        return envelope(404, "not_found", "No v1 operation answers this request.");
      }
      const match = /^\/runs\/([^/]+)(\/.*)?$/.exec(path);
      const run = match === null ? undefined : api.runs.get(match[1] ?? "");
      if (match === null || run === undefined)
        return envelope(404, "not_found", "No run with that id is visible to this token.");
      const rest = match[2] ?? "";
      if (method === "GET" && rest === "") {
        api.onRunPoll?.(run);
        return Response.json(api.runs.get(run.id) ?? run);
      }
      if (method === "POST" && rest === "/cancel") {
        if (run.terminal) return envelope(409, "run_finished", "This run has already finished.");
        return Response.json(
          api.setRun(run.id, {
            status: "failed",
            terminal: true,
            pendingPlan: null,
            error: { code: "cancelled", message: "cancelled by user" },
          }),
        );
      }
      if (method === "POST" && (rest === "/plan/approve" || rest === "/plan/reject")) {
        if (run.pendingPlan === null)
          return envelope(409, "no_pending_plan", "This run has no plan waiting for a decision.");
        api.setRun(run.id, { pendingPlan: null, status: "running" });
        return Response.json({
          runId: run.id,
          decision: rest === "/plan/approve" ? "approved" : "rejected",
        });
      }
      if (method === "GET" && rest === "/events") {
        const after = Number(url.searchParams.get("after") ?? "0");
        const log = api.events.get(run.id) ?? [];
        if ((headers.accept ?? "").includes("text/event-stream")) {
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              let closed = false;
              const close = () => {
                if (closed) return;
                closed = true;
                controller.close();
              };
              init?.signal?.addEventListener("abort", () => {
                if (closed) return;
                closed = true;
                controller.error(new DOMException("aborted", "AbortError"));
              });
              for (const event of log.filter((entry) => entry.seq > after))
                controller.enqueue(encoder.encode(frame(event)));
              const live: EventStream = {
                push(event) {
                  if (!closed) controller.enqueue(encoder.encode(frame(event)));
                },
                end() {
                  if (closed) return;
                  controller.enqueue(encoder.encode("event: stream.end\ndata: {}\n\n"));
                  close();
                },
              };
              if (api.onStream === null) live.end();
              else api.onStream(run.id, live);
            },
          });
          return new Response(stream, { headers: { "content-type": "text/event-stream" } });
        }
        const limit = Number(url.searchParams.get("limit") ?? "200");
        const pending = log.filter((entry) => entry.seq > after);
        const page = pending.slice(0, limit);
        return Response.json({
          data: page,
          nextAfter: page.at(-1)?.seq ?? after,
          hasMore: pending.length > limit,
          terminal: run.terminal,
        });
      }
      if (method === "GET" && rest === "/artifacts") return Response.json({ data: run.artifacts });
      const artifact = /^\/artifacts\/(.+)$/.exec(rest);
      if (method === "GET" && artifact !== null) {
        const found = api.artifacts.get(decodeURIComponent(artifact[1] ?? ""));
        return found === undefined
          ? envelope(404, "not_found", "No artifact with that id is visible to this token.")
          : Response.json(found);
      }
      return envelope(404, "not_found", "No v1 operation answers this request.");
    },
  };
  return api;
}

export interface MemoryFiles extends CliFiles {
  entries: Map<string, { content: string; mode: number }>;
}

export function memoryFiles(): MemoryFiles {
  const entries = new Map<string, { content: string; mode: number }>();
  return {
    entries,
    read: (file) => Promise.resolve(entries.get(file)?.content ?? null),
    mode: (file) => Promise.resolve(entries.get(file)?.mode ?? null),
    writePrivate(file, content) {
      entries.set(file, { content, mode: 0o600 });
      return Promise.resolve();
    },
    write(file, content) {
      entries.set(file, { content, mode: 0o644 });
      return Promise.resolve();
    },
    remove: (file) => Promise.resolve(entries.delete(file)),
  };
}

export interface TestIo extends CliIo {
  out: string[];
  err: string[];
  text(): string;
  errors(): string;
  interrupt(): void;
  prompts: string[];
}

export function createTestIo(overrides: Partial<CliIo> & { secret?: string; stdin?: string } = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const prompts: string[] = [];
  const controller = new AbortController();
  const { secret, stdin, ...rest } = overrides;
  const io: TestIo = {
    out,
    err,
    prompts,
    text: () => out.join(""),
    errors: () => err.join(""),
    interrupt: () => {
      controller.abort(new DOMException("Interrupted", "AbortError"));
    },
    env: {},
    homeDir: "/home/tester",
    platform: "linux",
    stdout: (text) => {
      out.push(text);
    },
    stderr: (text) => {
      err.push(text);
    },
    stdinIsTty: false,
    stdoutIsTty: false,
    readSecret: (prompt) => {
      prompts.push(prompt);
      return Promise.resolve(secret ?? "");
    },
    readStdin: () => Promise.resolve(stdin ?? ""),
    fetch: () => Promise.reject(new TypeError("no network in tests")),
    files: memoryFiles(),
    signal: controller.signal,
    now: () => Date.now(),
    sleep: () => Promise.resolve(),
    ...rest,
  };
  return io;
}
