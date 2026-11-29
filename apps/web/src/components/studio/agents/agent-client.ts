import { z } from "zod";

const ErrorBody = z.object({ error: z.object({ message: z.string() }) });

async function failureOf(response: Response): Promise<Error> {
  const body = ErrorBody.safeParse(await response.json().catch(() => null));
  return new Error(
    body.success ? body.data.error.message : `Request failed (${String(response.status)})`,
  );
}

async function request<T>(schema: z.ZodType<T>, path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, init);
  if (!response.ok) throw await failureOf(response);
  if (response.status === 204) return schema.parse(null);
  return schema.parse(await response.json());
}

const jsonInit = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

export const KnowledgeSourceSchema = z.object({
  id: z.uuid(),
  kind: z.enum(["file", "url", "text"]),
  title: z.string(),
  mediaType: z.string().nullable(),
  sourceUrl: z.string().nullable(),
  bytes: z.number(),
  status: z.enum(["indexed", "failed"]),
  chunks: z.number(),
  flagged: z.number(),
  error: z.string().nullable(),
  createdAt: z.string(),
});
export type KnowledgeSource = z.infer<typeof KnowledgeSourceSchema>;

export const MemoryFactSchema = z.object({
  id: z.uuid(),
  scope: z.enum(["visitor", "global"]),
  visitor: z.string().nullable(),
  fact: z.string(),
  sourceRunId: z.string().nullable(),
  updatedAt: z.string(),
  expiresAt: z.string(),
});
export type MemoryFact = z.infer<typeof MemoryFactSchema>;

export const ApiKeySchema = z.object({
  id: z.uuid(),
  name: z.string(),
  prefix: z.string(),
  createdAt: z.string(),
  lastUsedAt: z.string().nullable(),
  revokedAt: z.string().nullable(),
});
export type ApiKey = z.infer<typeof ApiKeySchema>;

export const ActivitySchema = z.object({
  runId: z.uuid(),
  status: z.string(),
  channel: z.string(),
  message: z.string(),
  createdAt: z.string(),
  finishedAt: z.string().nullable(),
  events: z.number(),
  tokens: z.number(),
  costMicroUsd: z.number(),
});
export type Activity = z.infer<typeof ActivitySchema>;

const base = (agentId: string) => `/api/agents/${encodeURIComponent(agentId)}`;
const list = <T>(item: z.ZodType<T>) => z.object({ data: z.array(item) });

export const agentApi = {
  knowledge: (agentId: string) =>
    request(list(KnowledgeSourceSchema), `${base(agentId)}/knowledge`).then((r) => r.data),
  addFile: (agentId: string, file: File) => {
    const form = new FormData();
    form.append("file", file);
    return request(KnowledgeSourceSchema, `${base(agentId)}/knowledge`, {
      method: "POST",
      body: form,
    });
  },
  addUrl: (agentId: string, url: string) =>
    request(
      KnowledgeSourceSchema,
      `${base(agentId)}/knowledge`,
      jsonInit("POST", { kind: "url", url }),
    ),
  addText: (agentId: string, title: string, body: string) =>
    request(
      KnowledgeSourceSchema,
      `${base(agentId)}/knowledge`,
      jsonInit("POST", { kind: "text", title, body }),
    ),
  removeKnowledge: (agentId: string, id: string) =>
    request(z.null(), `${base(agentId)}/knowledge/${id}`, { method: "DELETE" }),
  memory: (agentId: string) =>
    request(list(MemoryFactSchema), `${base(agentId)}/memory`).then((r) => r.data),
  editMemory: (agentId: string, id: string, fact: string) =>
    request(MemoryFactSchema, `${base(agentId)}/memory/${id}`, jsonInit("PATCH", { fact })),
  forget: (agentId: string, id: string) =>
    request(z.object({ deleted: z.number() }), `${base(agentId)}/memory/${id}`, {
      method: "DELETE",
    }),
  clearMemory: (agentId: string) =>
    request(z.object({ deleted: z.number() }), `${base(agentId)}/memory`, { method: "DELETE" }),
  keys: (agentId: string) =>
    request(list(ApiKeySchema), `${base(agentId)}/keys`).then((r) => r.data),
  createKey: (agentId: string, name: string) =>
    request(
      ApiKeySchema.extend({ key: z.string() }),
      `${base(agentId)}/keys`,
      jsonInit("POST", { name }),
    ),
  revokeKey: (agentId: string, id: string) =>
    request(z.null(), `${base(agentId)}/keys/${id}`, { method: "DELETE" }),
  activity: (agentId: string) =>
    request(list(ActivitySchema), `${base(agentId)}/activity`).then((r) => r.data),
  archive: (agentId: string) => request(z.null(), base(agentId), { method: "DELETE" }),
  importBundle: (bundle: unknown) =>
    request(
      z.object({ id: z.uuid(), slug: z.string(), version: z.number(), notes: z.array(z.string()) }),
      "/api/agents/import",
      jsonInit("POST", bundle),
    ),
};
