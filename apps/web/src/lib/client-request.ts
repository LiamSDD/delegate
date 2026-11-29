import { z } from "zod";

export type RequestResult<T> = { ok: true; data: T } | { ok: false; message: string };

export const NETWORK_MESSAGE = "Could not reach Delegate. Check your connection and try again.";
export const UNREADABLE_MESSAGE = "The server sent a reply this page does not understand.";

const ErrorSchema = z.object({
  error: z.object({ message: z.string().min(1), issues: z.array(z.string()).optional() }),
});

export function jsonInit(method: string, body?: unknown): RequestInit {
  return body === undefined
    ? { method }
    : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
}

export async function requestJson<T>(
  path: string,
  schema: z.ZodType<T>,
  init: RequestInit = {},
): Promise<RequestResult<T>> {
  let response: Response;
  try {
    response = await fetch(path, { cache: "no-store", ...init });
  } catch {
    return { ok: false, message: NETWORK_MESSAGE };
  }
  if (response.status === 204) {
    const empty = schema.safeParse(null);
    return empty.success
      ? { ok: true, data: empty.data }
      : { ok: false, message: UNREADABLE_MESSAGE };
  }
  const body: unknown = await response.json().catch(() => null);
  if (response.ok) {
    const parsed = schema.safeParse(body);
    return parsed.success
      ? { ok: true, data: parsed.data }
      : { ok: false, message: UNREADABLE_MESSAGE };
  }
  const failure = ErrorSchema.safeParse(body);
  return {
    ok: false,
    message: failure.success
      ? failure.data.error.message
      : `The server answered HTTP ${String(response.status)}.`,
  };
}

export class ClientRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ClientRequestError";
  }
}

export async function sendJson<T>(
  path: string,
  method: string,
  schema: z.ZodType<T>,
  body?: unknown,
): Promise<T> {
  const result = await requestJson(path, schema, jsonInit(method, body));
  if (!result.ok) throw new ClientRequestError(result.message);
  return result.data;
}

export function errorText(error: unknown, fallback = "Something went wrong."): string {
  return error instanceof ClientRequestError ? error.message : fallback;
}

export const NoContent = z.unknown();
