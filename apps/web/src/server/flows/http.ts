import type { ResolveDns } from "@delegate/runtime/security";
import { createPinnedFetch, systemResolveDns } from "@delegate/runtime/server";

import { assertPublicHost, validateWebhookUrl, WebhookUrlError } from "../webhooks/url";

export const FLOW_HTTP_TIMEOUT_MS = 15_000;
export const FLOW_HTTP_MAX_REQUEST_BYTES = 64 * 1024;
export const FLOW_HTTP_MAX_RESPONSE_BYTES = 256 * 1024;
export const FLOW_HTTP_CAPTURE_CHARS = 32_000;

export interface FlowHttpRequest {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  url: string;
  headers: Record<string, string>;
  body: string | null;
}

export interface FlowHttpResponse {
  status: number;
  contentType: string;
  body: string;
  truncated: boolean;
}

export class FlowHttpError extends Error {
  override readonly name = "FlowHttpError";
}

export type FlowHttp = (request: FlowHttpRequest) => Promise<FlowHttpResponse>;

export interface FlowHttpOptions {
  resolveDns?: ResolveDns;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

const BLOCKED_HEADERS = new Set([
  "host",
  "content-length",
  "connection",
  "transfer-encoding",
  "cookie",
  "proxy-authorization",
  "x-forwarded-for",
  "x-real-ip",
  "forwarded",
]);

async function readCapped(response: Response): Promise<{ text: string; truncated: boolean }> {
  if (response.body === null) return { text: "", truncated: false };
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      const room = FLOW_HTTP_MAX_RESPONSE_BYTES - total;
      if (chunk.value.byteLength > room) {
        chunks.push(chunk.value.subarray(0, room));
        total += room;
        truncated = true;
        break;
      }
      chunks.push(chunk.value);
      total += chunk.value.byteLength;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const text = new TextDecoder().decode(bytes);
  if (text.length > FLOW_HTTP_CAPTURE_CHARS)
    return { text: text.slice(0, FLOW_HTTP_CAPTURE_CHARS), truncated: true };
  return { text, truncated };
}

export function createFlowHttp(options: FlowHttpOptions = {}): FlowHttp {
  const resolveDns = options.resolveDns ?? systemResolveDns;
  const send = options.fetchImpl ?? createPinnedFetch(resolveDns);
  const timeoutMs = options.timeoutMs ?? FLOW_HTTP_TIMEOUT_MS;
  return async (request) => {
    let url: URL;
    try {
      url = validateWebhookUrl(request.url);
      await assertPublicHost(url, resolveDns);
    } catch (error) {
      if (error instanceof WebhookUrlError)
        throw new FlowHttpError(error.message.replace("webhook", "request"));
      throw error;
    }
    if (
      request.body !== null &&
      new TextEncoder().encode(request.body).byteLength > FLOW_HTTP_MAX_REQUEST_BYTES
    )
      throw new FlowHttpError("The request body is larger than 64 KB.");
    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries(request.headers))
      if (!BLOCKED_HEADERS.has(name.toLowerCase())) headers[name] = value;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, timeoutMs);
    try {
      const response = await send(url.href, {
        method: request.method,
        headers,
        ...(request.body === null || request.method === "GET" ? {} : { body: request.body }),
        redirect: "manual",
        signal: controller.signal,
      });
      const read = await readCapped(response);
      return {
        status: response.status,
        contentType: response.headers.get("content-type") ?? "",
        body: read.text,
        truncated: read.truncated,
      };
    } catch (error) {
      if (controller.signal.aborted)
        throw new FlowHttpError(`The request timed out after ${String(timeoutMs / 1000)} s.`);
      if (error instanceof FlowHttpError) throw error;
      throw new FlowHttpError(`The request to ${url.hostname} failed before a response arrived.`);
    } finally {
      clearTimeout(timer);
    }
  };
}
