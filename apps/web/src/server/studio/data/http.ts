import type { DataRefusal } from "@delegate/db/studio-data";
import type { z } from "zod";

export type DataErrorCode =
  | DataRefusal
  | "not_available"
  | "invalid_request"
  | "unauthorized"
  | "forbidden"
  | "forbidden_origin"
  | "rate_limited"
  | "method_not_allowed"
  | "encryption_unavailable"
  | "too_large"
  | "not_connected"
  | "test_failed"
  | "query_failed"
  | "query_timeout";

export const NO_STORE = {
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow",
} as const;

export function dataError(
  status: number,
  code: DataErrorCode,
  message: string,
  extra: { issues?: readonly string[]; headers?: Record<string, string> } = {},
): Response {
  return Response.json(
    {
      error: {
        code,
        message,
        ...(extra.issues === undefined || extra.issues.length === 0
          ? {}
          : { issues: [...extra.issues] }),
      },
    },
    { status, headers: { ...NO_STORE, ...extra.headers } },
  );
}

const REFUSAL_STATUS: Readonly<Record<DataRefusal, number>> = {
  not_found: 404,
  invalid: 400,
  table_exists: 409,
  table_quota: 409,
  row_quota: 409,
  byte_quota: 409,
  storage_full: 507,
  unique: 409,
  reference: 409,
  referenced: 409,
  column_in_use: 409,
  key_limit: 409,
  secret_limit: 409,
};

export function refusalResponse(
  refusal: { refusal: DataRefusal; message: string; issues?: string[] },
  headers: Record<string, string> = {},
): Response {
  return dataError(REFUSAL_STATUS[refusal.refusal], refusal.refusal, refusal.message, {
    ...(refusal.issues === undefined ? {} : { issues: refusal.issues }),
    headers,
  });
}

export function zodIssues(error: z.ZodError): string[] {
  return error.issues
    .slice(0, 8)
    .map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`.slice(0, 200));
}

export async function readBody<T extends z.ZodType>(
  request: Request,
  schema: T,
  maxBytes: number,
  headers: Record<string, string> = {},
): Promise<{ ok: true; value: z.infer<T> } | { ok: false; response: Response }> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > maxBytes)
    return {
      ok: false,
      response: dataError(413, "too_large", "The request body is too large.", { headers }),
    };
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > maxBytes)
    return {
      ok: false,
      response: dataError(413, "too_large", "The request body is too large.", { headers }),
    };
  let raw: unknown;
  try {
    raw = text === "" ? undefined : (JSON.parse(text) as unknown);
  } catch {
    return {
      ok: false,
      response: dataError(400, "invalid_request", "The body is not valid JSON.", { headers }),
    };
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success)
    return {
      ok: false,
      response: dataError(400, "invalid_request", "The request is not valid.", {
        issues: zodIssues(parsed.error),
        headers,
      }),
    };
  return { ok: true, value: parsed.data };
}
