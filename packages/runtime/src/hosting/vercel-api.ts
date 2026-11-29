import { z } from "zod";

import { redactSecrets } from "../redact";

export const VERCEL_API_ORIGIN = "https://api.vercel.com";
export const VERCEL_API_HOSTS: readonly string[] = ["api.vercel.com"];
const REQUEST_TIMEOUT_MS = 20_000;
const UPLOAD_TIMEOUT_MS = 60_000;

export type VercelApiErrorCode =
  | "blocked"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "invalid"
  | "rate_limited"
  | "unavailable";

export class VercelApiError extends Error {
  override readonly name = "VercelApiError";
  constructor(
    readonly code: VercelApiErrorCode,
    message: string,
    readonly status: number | null = null,
    readonly providerCode: string | null = null,
  ) {
    super(message);
  }
}

export function hostAllowlistFetch(
  allowedHosts: readonly string[],
  inner: typeof fetch,
): typeof fetch {
  const allowed = new Set(allowedHosts.map((host) => host.toLowerCase()));
  return (input, init) => {
    const raw = input instanceof Request ? input.url : input.toString();
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      return Promise.reject(new VercelApiError("blocked", "The request address is not valid."));
    }
    if (url.protocol !== "https:" || url.username !== "" || url.password !== "" || url.port !== "")
      return Promise.reject(
        new VercelApiError("blocked", "Only https requests to the Vercel API are allowed."),
      );
    if (!allowed.has(url.hostname.toLowerCase()))
      return Promise.reject(
        new VercelApiError("blocked", `Requests to ${url.hostname} are not allowed.`),
      );
    return inner(input, { ...init, redirect: "manual" });
  };
}

const ErrorBodySchema = z.object({
  error: z.object({ code: z.string().optional(), message: z.string().optional() }).optional(),
});

const UserSchema = z.object({
  user: z.object({
    id: z.string().min(1),
    name: z.string().nullable().optional(),
    username: z.string().min(1),
    email: z.string().optional(),
    defaultTeamId: z.string().nullable().optional(),
  }),
});

const TeamSchema = z.object({
  id: z.string().min(1),
  name: z.string().nullable().optional(),
  slug: z.string(),
});

const ProjectSchema = z.object({ id: z.string().min(1), name: z.string().min(1) });

const READY_STATES = [
  "QUEUED",
  "INITIALIZING",
  "BUILDING",
  "READY",
  "ERROR",
  "CANCELED",
  "BLOCKED",
] as const;
export type VercelReadyState = (typeof READY_STATES)[number];

const DeploymentSchema = z.object({
  id: z.string().min(1),
  url: z.string().min(1),
  readyState: z.enum(READY_STATES).optional(),
  status: z.enum(READY_STATES).optional(),
  errorMessage: z.string().nullable().optional(),
  alias: z.array(z.string()).optional(),
  target: z.string().nullable().optional(),
  createdAt: z.number().optional(),
});
export interface VercelDeployment {
  id: string;
  url: string;
  readyState: VercelReadyState;
  errorMessage: string | null;
  alias: string[];
  target: string | null;
}

const EventSchema = z.object({
  type: z.string(),
  created: z.number().optional(),
  date: z.number().optional(),
  text: z.string().optional(),
  level: z.string().optional(),
  payload: z.object({ text: z.string().optional(), date: z.number().optional() }).optional(),
});
export interface BuildEvent {
  at: number | null;
  type: string;
  text: string;
  level: "error" | "warning" | null;
}

const RuntimeLogSchema = z.object({
  level: z.string(),
  message: z.string(),
  timestampInMs: z.number().optional(),
  requestMethod: z.string().optional(),
  requestPath: z.string().optional(),
  responseStatusCode: z.number().optional(),
  source: z.string().optional(),
});
export type RuntimeLog = z.infer<typeof RuntimeLogSchema>;

const VerificationSchema = z.object({
  type: z.string(),
  domain: z.string(),
  value: z.string(),
  reason: z.string().optional(),
});

const ProjectDomainSchema = z.object({
  name: z.string().min(1),
  apexName: z.string().min(1),
  verified: z.boolean(),
  verification: z.array(VerificationSchema).optional(),
});
export type ProjectDomain = z.infer<typeof ProjectDomainSchema>;

const DomainConfigSchema = z.object({
  misconfigured: z.boolean(),
  configuredBy: z.string().nullable().optional(),
  recommendedIPv4: z.array(z.object({ rank: z.number(), value: z.array(z.string()) })).optional(),
  recommendedCNAME: z.array(z.object({ rank: z.number(), value: z.string() })).optional(),
});
export type DomainConfig = z.infer<typeof DomainConfigSchema>;

const EnvResultSchema = z.object({
  failed: z
    .array(
      z.object({
        error: z.object({ code: z.string().optional(), message: z.string().optional() }),
      }),
    )
    .optional(),
});

export interface DeploymentFileRef {
  file: string;
  sha: string;
  size: number;
}

export interface ProjectSettings {
  framework: string | null;
  installCommand?: string | null;
  buildCommand?: string | null;
  outputDirectory?: string | null;
}

export interface VercelClientOptions {
  token: string;
  teamId: string | null;
  fetchImpl: typeof fetch;
}

function parseErrorBody(text: string): z.infer<typeof ErrorBodySchema> {
  try {
    return ErrorBodySchema.parse(JSON.parse(text));
  } catch {
    return {};
  }
}

function errorCode(status: number): VercelApiErrorCode {
  if (status === 401) return "unauthorized";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 409) return "conflict";
  if (status === 429) return "rate_limited";
  if (status >= 400 && status < 500) return "invalid";
  return "unavailable";
}

export function createVercelClient(options: VercelClientOptions) {
  const known = [options.token];
  const clean = (text: string) => redactSecrets(text, known).slice(0, 300);

  function url(path: string, query: Record<string, string | undefined> = {}): string {
    const target = new URL(path, VERCEL_API_ORIGIN);
    if (options.teamId !== null) target.searchParams.set("teamId", options.teamId);
    for (const [key, value] of Object.entries(query))
      if (value !== undefined) target.searchParams.set(key, value);
    return target.toString();
  }

  async function send(
    method: string,
    path: string,
    init: {
      query?: Record<string, string | undefined>;
      json?: unknown;
      body?: Uint8Array;
      headers?: Record<string, string>;
      timeoutMs?: number;
      signal?: AbortSignal;
    } = {},
  ): Promise<Response> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${options.token}`,
      Accept: "application/json",
      ...init.headers,
    };
    if (init.json !== undefined) headers["Content-Type"] = "application/json";
    const timeout = AbortSignal.timeout(init.timeoutMs ?? REQUEST_TIMEOUT_MS);
    let response: Response;
    try {
      response = await options.fetchImpl(url(path, init.query), {
        method,
        headers,
        signal: init.signal === undefined ? timeout : AbortSignal.any([timeout, init.signal]),
        ...(init.json !== undefined
          ? { body: JSON.stringify(init.json) }
          : init.body !== undefined
            ? { body: init.body as Uint8Array<ArrayBuffer> }
            : {}),
      });
    } catch (error) {
      if (error instanceof VercelApiError) throw error;
      throw new VercelApiError(
        "unavailable",
        `Vercel did not answer: ${clean(error instanceof Error ? error.message : "network error")}`,
      );
    }
    if (response.ok) return response;
    const text = await response.text().catch(() => "");
    const parsed = parseErrorBody(text);
    throw new VercelApiError(
      errorCode(response.status),
      clean(parsed.error?.message ?? `Vercel answered ${String(response.status)}.`),
      response.status,
      parsed.error?.code ?? null,
    );
  }

  async function json<T extends z.ZodType>(
    schema: T,
    method: string,
    path: string,
    init: Parameters<typeof send>[2] = {},
  ): Promise<z.infer<T>> {
    const response = await send(method, path, init);
    const body: unknown = await response.json().catch(() => {
      throw new VercelApiError("unavailable", "Vercel returned a response that is not JSON.");
    });
    const parsed = schema.safeParse(body);
    if (!parsed.success)
      throw new VercelApiError("unavailable", "Vercel returned a response in an unexpected shape.");
    return parsed.data;
  }

  function deployment(raw: z.infer<typeof DeploymentSchema>): VercelDeployment {
    return {
      id: raw.id,
      url: raw.url,
      readyState: raw.readyState ?? raw.status ?? "QUEUED",
      errorMessage: raw.errorMessage ?? null,
      alias: raw.alias ?? [],
      target: raw.target ?? null,
    };
  }

  const path = (value: string) => encodeURIComponent(value);

  return {
    async getUser() {
      const { user } = await json(UserSchema, "GET", "/v2/user");
      return {
        id: user.id,
        name: user.name ?? user.username,
        username: user.username,
        defaultTeamId: user.defaultTeamId ?? null,
      };
    },
    async getTeam(teamId: string) {
      const team = await json(TeamSchema, "GET", `/v2/teams/${path(teamId)}`);
      return { id: team.id, name: team.name ?? team.slug, slug: team.slug };
    },
    async findProject(idOrName: string) {
      try {
        return await json(ProjectSchema, "GET", `/v9/projects/${path(idOrName)}`);
      } catch (error) {
        if (error instanceof VercelApiError && error.code === "not_found") return null;
        throw error;
      }
    },
    createProject(input: { name: string; framework: string | null }) {
      return json(ProjectSchema, "POST", "/v11/projects", { json: input });
    },
    async upsertEnv(projectId: string, vars: Readonly<Record<string, string>>) {
      const entries = Object.entries(vars);
      if (entries.length === 0) return;
      const result = await json(EnvResultSchema, "POST", `/v10/projects/${path(projectId)}/env`, {
        query: { upsert: "true" },
        json: entries.map(([key, value]) => ({
          key,
          value,
          type: "encrypted",
          target: ["production", "preview"],
        })),
      });
      const failed = result.failed ?? [];
      if (failed.length > 0)
        throw new VercelApiError(
          "invalid",
          clean(failed[0]?.error.message ?? "Vercel refused an environment variable."),
          null,
          failed[0]?.error.code ?? null,
        );
    },
    async listEnv(projectId: string) {
      const listed = await json(
        z.object({
          envs: z.array(z.object({ id: z.string().min(1).max(100), key: z.string().max(256) })),
        }),
        "GET",
        `/v10/projects/${path(projectId)}/env`,
      );
      return listed.envs;
    },
    async removeEnv(projectId: string, envId: string) {
      await send("DELETE", `/v9/projects/${path(projectId)}/env/${path(envId)}`);
    },
    async uploadFile(bytes: Uint8Array, sha1: string) {
      await send("POST", "/v2/files", {
        body: bytes,
        timeoutMs: UPLOAD_TIMEOUT_MS,
        headers: {
          "Content-Type": "application/octet-stream",
          "Content-Length": String(bytes.byteLength),
          "x-vercel-digest": sha1,
        },
      });
    },
    async createDeployment(input: {
      name: string;
      project: string;
      files?: readonly DeploymentFileRef[];
      deploymentId?: string;
      projectSettings?: ProjectSettings;
      meta?: Record<string, string>;
    }) {
      return deployment(
        await json(DeploymentSchema, "POST", "/v13/deployments", {
          query: { skipAutoDetectionConfirmation: "1", forceNew: "1" },
          json: { ...input, target: "production" },
        }),
      );
    },
    async getDeployment(id: string) {
      return deployment(await json(DeploymentSchema, "GET", `/v13/deployments/${path(id)}`));
    },
    async deploymentEvents(id: string, limit = 400): Promise<BuildEvent[]> {
      const events = await json(z.array(z.unknown()), "GET", `/v3/deployments/${path(id)}/events`, {
        query: { direction: "forward", limit: String(limit), builds: "1" },
      });
      return events.flatMap((raw) => {
        const parsed = EventSchema.safeParse(raw);
        if (!parsed.success) return [];
        const event = parsed.data;
        const text = event.payload?.text ?? event.text ?? "";
        if (text === "") return [];
        return [
          {
            at: event.payload?.date ?? event.date ?? event.created ?? null,
            type: event.type,
            text: clean(text),
            level:
              event.level === "error" || event.type === "stderr" || event.type === "fatal"
                ? "error"
                : event.level === "warning"
                  ? "warning"
                  : null,
          },
        ];
      });
    },
    async runtimeLogs(
      projectId: string,
      deploymentId: string,
      limits: { maxMs: number; maxLines: number },
    ): Promise<RuntimeLog[]> {
      const stop = new AbortController();
      const timer = setTimeout(() => {
        stop.abort();
      }, limits.maxMs);
      const logs: RuntimeLog[] = [];
      try {
        const response = await send(
          "GET",
          `/v1/projects/${path(projectId)}/deployments/${path(deploymentId)}/runtime-logs`,
          { signal: stop.signal, timeoutMs: limits.maxMs + 1_000 },
        );
        const body: ReadableStream<Uint8Array> | null = response.body;
        if (body === null) return logs;
        const reader = body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (logs.length < limits.maxLines) {
          const chunk = (await reader.read()) as { done: boolean; value?: Uint8Array };
          if (chunk.done || chunk.value === undefined) break;
          buffer += decoder.decode(chunk.value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines) {
            if (line.trim() === "") continue;
            try {
              const parsed = RuntimeLogSchema.safeParse(JSON.parse(line));
              if (parsed.success)
                logs.push({ ...parsed.data, message: clean(parsed.data.message) });
            } catch {
              continue;
            }
          }
        }
        await reader.cancel().catch(() => undefined);
      } catch (error) {
        if (!stop.signal.aborted) throw error;
      } finally {
        clearTimeout(timer);
      }
      return logs.slice(0, limits.maxLines);
    },
    addDomain(projectId: string, name: string) {
      return json(ProjectDomainSchema, "POST", `/v10/projects/${path(projectId)}/domains`, {
        json: { name },
      });
    },
    async listDomains(projectId: string) {
      const listed = await json(
        z.object({ domains: z.array(ProjectDomainSchema) }),
        "GET",
        `/v9/projects/${path(projectId)}/domains`,
      );
      return listed.domains;
    },
    getDomain(projectId: string, name: string) {
      return json(
        ProjectDomainSchema,
        "GET",
        `/v9/projects/${path(projectId)}/domains/${path(name)}`,
      );
    },
    verifyDomain(projectId: string, name: string) {
      return json(
        ProjectDomainSchema,
        "POST",
        `/v9/projects/${path(projectId)}/domains/${path(name)}/verify`,
      );
    },
    domainConfig(name: string, projectId: string) {
      return json(DomainConfigSchema, "GET", `/v6/domains/${path(name)}/config`, {
        query: { projectIdOrName: projectId },
      });
    },
    async removeDomain(projectId: string, name: string) {
      await send("DELETE", `/v9/projects/${path(projectId)}/domains/${path(name)}`);
    },
    async deleteProject(idOrName: string): Promise<boolean> {
      try {
        await send("DELETE", `/v9/projects/${path(idOrName)}`);
        return true;
      } catch (error) {
        if (error instanceof VercelApiError && error.code === "not_found") return false;
        throw error;
      }
    },
    async createTransferRequest(
      idOrName: string,
      callback: { callbackUrl: string; callbackSecret: string },
    ): Promise<string> {
      const created = await json(
        z.object({ code: z.string().min(1).max(200) }),
        "POST",
        `/projects/${path(idOrName)}/transfer-request`,
        { json: callback },
      );
      return created.code;
    },
    async promote(projectId: string, deploymentId: string) {
      await send("POST", `/v10/projects/${path(projectId)}/promote/${path(deploymentId)}`);
    },
  };
}

export type VercelClient = ReturnType<typeof createVercelClient>;
