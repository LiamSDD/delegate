import { z } from "zod";

import {
  A2A_LEGACY_VERSION,
  A2A_PROTOCOL_VERSION,
  A2A_SUPPORTED_VERSIONS,
  type A2aVersion,
} from "./schemas";

export const A2A_METHODS = [
  "SendMessage",
  "SendStreamingMessage",
  "GetTask",
  "ListTasks",
  "CancelTask",
  "SubscribeToTask",
  "CreateTaskPushNotificationConfig",
  "GetTaskPushNotificationConfig",
  "ListTaskPushNotificationConfigs",
  "DeleteTaskPushNotificationConfig",
  "GetExtendedAgentCard",
] as const;
export type A2aMethod = (typeof A2A_METHODS)[number];

export const A2A_METHOD_ALIASES: Readonly<Record<string, A2aMethod>> = {
  "message/send": "SendMessage",
  "message/stream": "SendStreamingMessage",
  "tasks/get": "GetTask",
  "tasks/cancel": "CancelTask",
  "tasks/resubscribe": "SubscribeToTask",
  "tasks/pushNotificationConfig/set": "CreateTaskPushNotificationConfig",
  "tasks/pushNotificationConfig/get": "GetTaskPushNotificationConfig",
  "tasks/pushNotificationConfig/list": "ListTaskPushNotificationConfigs",
  "tasks/pushNotificationConfig/delete": "DeleteTaskPushNotificationConfig",
  "agent/getAuthenticatedExtendedCard": "GetExtendedAgentCard",
};

export const A2A_ERRORS = {
  parseError: -32_700,
  invalidRequest: -32_600,
  methodNotFound: -32_601,
  invalidParams: -32_602,
  internal: -32_603,
  taskNotFound: -32_001,
  taskNotCancelable: -32_002,
  pushNotificationNotSupported: -32_003,
  unsupportedOperation: -32_004,
  contentTypeNotSupported: -32_005,
  invalidAgentResponse: -32_006,
  extendedAgentCardNotConfigured: -32_007,
  extensionSupportRequired: -32_008,
  versionNotSupported: -32_009,
} as const;

export type RpcId = string | number | null;

export interface RpcErrorBody {
  jsonrpc: "2.0";
  id: RpcId;
  error: { code: number; message: string; data?: unknown };
}

export interface RpcResultBody {
  jsonrpc: "2.0";
  id: RpcId;
  result: unknown;
}

export function rpcError(id: RpcId, code: number, message: string, data?: unknown): RpcErrorBody {
  return { jsonrpc: "2.0", id, error: { code, message, ...(data === undefined ? {} : { data }) } };
}

export function rpcResult(id: RpcId, result: unknown): RpcResultBody {
  return { jsonrpc: "2.0", id, result };
}

const RequestSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string().max(200), z.number(), z.null()]).optional(),
  method: z.string().min(1).max(100),
  params: z.unknown().optional(),
});

export interface A2aRequest {
  id: RpcId;
  method: A2aMethod;
  legacyName: boolean;
  params: unknown;
}

export function parseA2aRequest(body: unknown): A2aRequest | RpcErrorBody {
  if (Array.isArray(body))
    return rpcError(null, A2A_ERRORS.invalidRequest, "Batch requests are not supported.");
  const parsed = RequestSchema.safeParse(body);
  if (!parsed.success)
    return rpcError(null, A2A_ERRORS.invalidRequest, "The body is not a JSON-RPC 2.0 request.");
  const id = parsed.data.id ?? null;
  const known: readonly string[] = A2A_METHODS;
  const alias = A2A_METHOD_ALIASES[parsed.data.method];
  const method =
    alias ?? (known.includes(parsed.data.method) ? (parsed.data.method as A2aMethod) : undefined);
  if (method === undefined)
    return rpcError(
      id,
      A2A_ERRORS.methodNotFound,
      `Unknown method ${parsed.data.method.slice(0, 100)}.`,
    );
  return { id, method, legacyName: alias !== undefined, params: parsed.data.params ?? {} };
}

export function resolveA2aVersion(
  header: string | null,
  legacyName: boolean,
): A2aVersion | RpcErrorBody {
  const value = header?.trim() ?? "";
  if (value === "") return legacyName ? A2A_LEGACY_VERSION : A2A_PROTOCOL_VERSION;
  const normalized = value === "1" ? A2A_PROTOCOL_VERSION : value;
  const supported: readonly string[] = A2A_SUPPORTED_VERSIONS;
  if (!supported.includes(normalized))
    return rpcError(
      null,
      A2A_ERRORS.versionNotSupported,
      `A2A version ${value.slice(0, 20)} is not supported.`,
      {
        supported: [...A2A_SUPPORTED_VERSIONS],
      },
    );
  return normalized as A2aVersion;
}

export function isRpcError(value: unknown): value is RpcErrorBody {
  return typeof value === "object" && value !== null && "error" in value && "jsonrpc" in value;
}
