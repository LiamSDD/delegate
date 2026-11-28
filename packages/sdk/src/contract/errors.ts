import { z } from "zod";

export const API_ERROR_STATUS = {
  invalid_request: 400,
  invalid_json: 400,
  invalid_url: 400,
  invalid_idempotency_key: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  run_finished: 409,
  no_pending_plan: 409,
  conflict: 409,
  limit_reached: 409,
  embed_revoked: 409,
  version_conflict: 409,
  slug_taken: 409,
  agent_limit: 409,
  endpoint_exists: 409,
  endpoint_limit: 409,
  idempotency_in_progress: 409,
  payload_too_large: 413,
  unsupported_media_type: 415,
  idempotency_key_reused: 422,
  static_only: 422,
  deployment_url_invalid: 422,
  deployment_url_private: 422,
  deployment_url_not_https: 422,
  rate_limited: 429,
  internal: 500,
  unavailable: 503,
  storage_full: 507,
} as const;

export type ApiErrorCode = keyof typeof API_ERROR_STATUS;

export const API_ERROR_CODES = Object.keys(API_ERROR_STATUS) as [ApiErrorCode, ...ApiErrorCode[]];

export const API_ERROR_MEANINGS: Record<ApiErrorCode, string> = {
  invalid_request: "The path, query or body does not match the contract; `issues` lists why.",
  invalid_json: "The request body is not valid JSON.",
  invalid_url:
    "The target URL is not allowed: not a public company website or GitHub repository for a run, not a public https host for a webhook.",
  invalid_idempotency_key: "The Idempotency-Key header is empty, too long or not printable ASCII.",
  unauthorized: "The bearer token is missing, malformed, unknown or revoked.",
  forbidden: "The token's user is not allowed to do this.",
  not_found: "Nothing with that id is visible to this token's workspace.",
  run_finished: "The run already reached a terminal state.",
  no_pending_plan: "The run has no plan waiting for a decision.",
  conflict:
    "The project is busy or moved on: a build is running, nothing changed, or the parent version is no longer the head.",
  limit_reached: "A workspace or project limit is reached (projects, versions or embeds).",
  embed_revoked: "The embed was removed; create a new one instead.",
  version_conflict:
    "Someone saved this agent since you read it; read it again and reapply your edit.",
  slug_taken: "Another agent in this workspace already uses this slug.",
  agent_limit: "The workspace has as many active agents as it may have; archive one first.",
  endpoint_exists: "This URL already receives the workspace's webhooks.",
  endpoint_limit:
    "The workspace has as many webhook endpoints as it may have; unsubscribe one first.",
  idempotency_in_progress: "A request with this Idempotency-Key is still being processed.",
  payload_too_large: "The request body is larger than this operation accepts.",
  unsupported_media_type: "The request body must be application/json.",
  idempotency_key_reused: "This Idempotency-Key was already used with a different request.",
  static_only:
    "Only static builds (kit pages and Vite apps) are served as embeds; embed a server build from your own deployment.",
  deployment_url_invalid: "The deployment address is not a valid https URL with a host name.",
  deployment_url_private: "The deployment address points at a private, local or metadata address.",
  deployment_url_not_https: "The deployment address does not use https.",
  rate_limited: "A request or run quota is used up; Retry-After says when to try again.",
  internal: "The server failed; quote the requestId when reporting it.",
  unavailable: "A dependency (model capacity, the knowledge store) is unavailable right now.",
  storage_full: "The workspace or Studio has no storage left.",
};

export const ApiErrorCodeSchema = z.enum(API_ERROR_CODES);

export const ErrorEnvelopeSchema = z
  .object({
    error: z.object({
      code: ApiErrorCodeSchema.describe("Stable machine-readable code."),
      message: z.string().describe("Human-readable explanation; wording may change."),
      requestId: z.string().describe("Also sent as the X-Request-Id response header."),
      issues: z
        .array(z.string())
        .optional()
        .describe("Validation problems, one per entry, as `path: problem`."),
    }),
  })
  .describe("The body of every non-2xx response.");
export type ErrorEnvelope = z.infer<typeof ErrorEnvelopeSchema>;

export const LooseErrorEnvelopeSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    requestId: z.string().optional(),
    issues: z.array(z.string()).optional(),
  }),
});
