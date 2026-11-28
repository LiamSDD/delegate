import {
  AI_GATEWAY_PATH,
  AiGatewayResponseSchema,
  ChangeStartedSchema,
  STUDIO_API,
  type AiGatewayResponse,
  type SpecOp,
} from "@delegate/studio";
import { z } from "zod";

import {
  AiKeyCreatedSchema,
  AiKeysViewSchema,
  type AiKeyCreated,
  type AiKeysView,
} from "@/server/studio/ai/views";

export type Loaded<T> = { ok: true; value: T } | { ok: false; message: string };

const ErrorSchema = z.object({
  error: z.object({ message: z.string().min(1), issues: z.array(z.string()).optional() }),
});

const OFFLINE = "Could not reach Delegate. Check the connection and try again.";

async function failure(response: Response): Promise<{ ok: false; message: string }> {
  const parsed = ErrorSchema.safeParse(await response.json().catch(() => null));
  if (!parsed.success)
    return { ok: false, message: `The server answered HTTP ${String(response.status)}.` };
  const issues = parsed.data.error.issues ?? [];
  return {
    ok: false,
    message:
      issues.length === 0
        ? parsed.data.error.message
        : `${parsed.data.error.message} ${issues.join(" ")}`,
  };
}

function json(method: string, body?: unknown): RequestInit {
  return {
    method,
    headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  };
}

export async function callGateway(
  token: string,
  featureId: string,
  input: string,
): Promise<AiGatewayResponse> {
  try {
    const response = await fetch(
      AI_GATEWAY_PATH,
      json("POST", { credential: { via: "preview", token }, featureId, input }),
    );
    const parsed = AiGatewayResponseSchema.safeParse(await response.json().catch(() => null));
    if (parsed.success) return parsed.data;
    return {
      ok: false,
      error: {
        code: "not_available",
        message: `The gateway answered HTTP ${String(response.status)}.`,
      },
    };
  } catch {
    return { ok: false, error: { code: "not_available", message: OFFLINE } };
  }
}

export async function loadKeys(projectId: string): Promise<Loaded<AiKeysView>> {
  try {
    const response = await fetch(STUDIO_API.aiKeys(projectId), { cache: "no-store" });
    if (!response.ok) return await failure(response);
    const parsed = AiKeysViewSchema.safeParse(await response.json());
    return parsed.success
      ? { ok: true, value: parsed.data }
      : { ok: false, message: "The key list could not be read." };
  } catch {
    return { ok: false, message: OFFLINE };
  }
}

export async function createKey(
  projectId: string,
  origins: string[],
): Promise<Loaded<AiKeyCreated>> {
  try {
    const response = await fetch(STUDIO_API.aiKeys(projectId), json("POST", { origins }));
    if (!response.ok) return await failure(response);
    const parsed = AiKeyCreatedSchema.safeParse(await response.json());
    return parsed.success
      ? { ok: true, value: parsed.data }
      : { ok: false, message: "The new key could not be read." };
  } catch {
    return { ok: false, message: OFFLINE };
  }
}

export async function revokeKey(projectId: string, keyId: string): Promise<Loaded<null>> {
  try {
    const response = await fetch(STUDIO_API.aiKeys(projectId), json("DELETE", { keyId }));
    return response.ok ? { ok: true, value: null } : await failure(response);
  } catch {
    return { ok: false, message: OFFLINE };
  }
}

export async function requestChange(
  projectId: string,
  parentVersionId: string,
  ops: SpecOp[],
): Promise<Loaded<{ runId: string }>> {
  try {
    const response = await fetch(
      STUDIO_API.changes(projectId),
      json("POST", { parentVersionId, ops }),
    );
    if (!response.ok) return await failure(response);
    const parsed = ChangeStartedSchema.safeParse(await response.json());
    return parsed.success
      ? { ok: true, value: { runId: parsed.data.runId } }
      : { ok: false, message: "The change was sent, but its answer could not be read." };
  } catch {
    return { ok: false, message: OFFLINE };
  }
}

export interface AnswerPart {
  text: string;
  citation?: number;
}

export function answerParts(text: string): AnswerPart[] {
  const parts: AnswerPart[] = [];
  let last = 0;
  for (const match of text.matchAll(/\[(\d{1,2})\]/g)) {
    const at = match.index;
    if (at > last) parts.push({ text: text.slice(last, at) });
    parts.push({ text: match[0], citation: Number(match[1]) });
    last = at + match[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}

export function retryLabel(seconds: number | undefined): string | null {
  if (seconds === undefined) return null;
  if (seconds < 90) return `Try again in ${String(seconds)} seconds.`;
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 90) return `Try again in ${String(minutes)} minutes.`;
  return `Try again in about ${String(Math.ceil(minutes / 60))} hours.`;
}
