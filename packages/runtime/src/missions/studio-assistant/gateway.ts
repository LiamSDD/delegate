import {
  AI_ERROR_STATUS,
  AI_GATEWAY_QUOTA_ORDER,
  AI_INPUT_MAX_CHARS,
  AI_RELAY_REQUIREMENTS,
  ASSISTANT_FEATURE_ID,
  AiGatewayRequestSchema,
  AiGatewayResponseSchema,
  AiOriginSchema,
  AiOutputSchema,
  SHARED_QUOTA_SCOPES,
  STUDIO_COPY,
  STUDIO_QUOTAS,
  quotaLimit,
  retryAfterSeconds,
  type AiCredential,
  type AiErrorCode,
  type AiFeature,
  type AiGateway,
  type AiGatewayContext,
  type AiGatewayRequest,
  type AiGatewayResponse,
  type ProjectSpec,
  type PublicStudioReader,
  type QuotaDecision,
  type QuotaScope,
  type QuotaStore,
  type QuotaTake,
} from "@delegate/studio";
import { aiKeyLookup } from "@delegate/studio/node";

import { ASSISTANT_LIMITS } from "./answer";
import { type StudioAiResult } from "./context";

export const AI_GATEWAY_BODY_MAX_BYTES = 12_288;
export const AI_PREFLIGHT_MAX_AGE_SECONDS = 600;

export const GATEWAY_GUARDS = [
  "gateway:content-type",
  "gateway:body",
  "gateway:schema",
  "gateway:input",
  "gateway:relay",
  "gateway:origin",
  "gateway:credential",
  "gateway:feature",
  "gateway:quota-narrow",
  "gateway:quota-shared",
  "gateway:model",
  "gateway:output",
] as const;
export type GatewayGuard = (typeof GATEWAY_GUARDS)[number];

export interface AiProjectSource {
  projectId: string;
  workspaceId: string;
  guest: boolean;
  spec: ProjectSpec;
}

export interface AiRunRequest {
  spec: ProjectSpec;
  feature: AiFeature | null;
  input: string;
}

export interface StudioAiGatewayDeps {
  appOrigin: string;
  quotas: QuotaStore;
  reader: Pick<PublicStudioReader, "resolvePublication" | "resolveAiKey">;
  resolvePreview(token: string, now: Date): Promise<AiProjectSource | null>;
  run(request: AiRunRequest): Promise<StudioAiResult>;
  now?: () => Date;
}

export interface GatewayRequestContext extends AiGatewayContext {
  secFetchSite?: string | null;
  contentType?: string | null;
}

export interface GatewayOutcome {
  body: AiGatewayResponse;
  guard: GatewayGuard | null;
  allowOrigin: string | null;
  modelCalled: boolean;
  quota: QuotaDecision[] | null;
}

const MESSAGES: Record<AiErrorCode, string> = {
  not_available: STUDIO_COPY.notAvailable.title,
  invalid_request:
    "The AI gateway accepts a credential, a declared feature id and one input, and nothing else.",
  credential_invalid: "This preview, share link or key is not valid, or has expired.",
  origin_not_allowed: "This site is not allowed to use this project's AI features.",
  feature_unknown: "This project does not offer that AI feature.",
  input_too_long: "The text is longer than this feature accepts.",
  quota_exhausted: STUDIO_COPY.aiQuota,
  at_capacity: STUDIO_COPY.aiAtCapacity,
  refused: "The model declined to answer this request.",
  output_invalid:
    "The model's answer did not fit this feature, so it is not shown. Trying again usually works.",
};

const RELAY_MESSAGE =
  "AI calls for previews and shared pages are accepted only from Delegate's own pages.";

const QUOTA_MESSAGES: Partial<Record<QuotaScope, string>> = {
  "ai.key-ip.minute": "Too many AI requests from this address in the last minute.",
  "ai.ip.hour": "Too many AI requests from this address in the last hour.",
};

export function gatewayError(
  code: AiErrorCode,
  message: string = MESSAGES[code],
  retryAfter?: number,
): AiGatewayResponse {
  return {
    ok: false,
    error: {
      code,
      message: message.slice(0, 300),
      ...(retryAfter === undefined ? {} : { retryAfterSeconds: retryAfter }),
    },
  };
}

export function gatewayHeaders(
  body: AiGatewayResponse,
  allowOrigin: string | null,
): Record<string, string> {
  return {
    "Cache-Control": "no-store",
    "X-Robots-Tag": "noindex, nofollow",
    "X-Content-Type-Options": "nosniff",
    Vary: "Origin",
    ...(body.ok || body.error.retryAfterSeconds === undefined
      ? {}
      : { "Retry-After": String(body.error.retryAfterSeconds) }),
    ...(allowOrigin === null ? {} : { "Access-Control-Allow-Origin": allowOrigin }),
  };
}

export function gatewayResponse(
  body: AiGatewayResponse,
  allowOrigin: string | null = null,
): Response {
  const checked = AiGatewayResponseSchema.parse(body);
  return Response.json(checked, {
    status: checked.ok ? 200 : AI_ERROR_STATUS[checked.error.code],
    headers: gatewayHeaders(checked, allowOrigin),
  });
}

function mediaType(header: string | null | undefined): string {
  return (header ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
}

function cleanOrigin(origin: string | null | undefined): string | null {
  if (origin === null || origin === undefined) return null;
  const trimmed = origin.trim();
  return trimmed === "" || trimmed === "null" ? null : trimmed;
}

async function readCapped(request: Request): Promise<string | null> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > AI_GATEWAY_BODY_MAX_BYTES) return null;
  if (request.body === null) return "";
  const reader: ReadableStreamDefaultReader<Uint8Array> = request.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > AI_GATEWAY_BODY_MAX_BYTES) {
      await reader.cancel();
      return null;
    }
    parts.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

function inputTooLong(error: {
  issues: readonly { path: PropertyKey[]; code: string }[];
}): boolean {
  return (
    error.issues.length > 0 &&
    error.issues.every((issue) => issue.path[0] === "input" && issue.code === "too_big")
  );
}

interface Resolved {
  source: AiProjectSource;
  subject: string;
  allowOrigin: string | null;
}

interface Refusal {
  code: AiErrorCode;
  guard: GatewayGuard;
  message?: string;
}

export function aiQuotaTakes(input: {
  credentialSubject: string;
  address: string;
  projectId: string;
  guest: boolean;
}): QuotaTake[] {
  const subjects: Record<(typeof AI_GATEWAY_QUOTA_ORDER)[number], string> = {
    "ai.key-ip.minute": `${input.credentialSubject}@${input.address}`,
    "ai.ip.hour": input.address,
    "ai.project.day": input.projectId,
    "ai.global.minute": "gateway",
    "ai.global.day": "gateway",
  };
  return AI_GATEWAY_QUOTA_ORDER.map((scope) => ({
    scope,
    subject: subjects[scope],
    limit: quotaLimit(scope, input.guest),
    windowSeconds: STUDIO_QUOTAS[scope].windowSeconds,
  }));
}

export async function peekQuota(
  quotas: QuotaStore,
  scope: QuotaScope,
  subject: string,
): Promise<QuotaDecision> {
  return quotas.take({
    scope,
    subject,
    limit: 1,
    windowSeconds: STUDIO_QUOTAS[scope].windowSeconds,
    cost: 2,
  });
}

export interface AiUsageToday {
  used: number;
  limit: number;
  resetsAt: string;
  guest: boolean;
}

export async function aiUsageToday(
  quotas: QuotaStore,
  project: { projectId: string; guest: boolean },
): Promise<AiUsageToday> {
  const limit = quotaLimit("ai.project.day", project.guest);
  const peek = await peekQuota(quotas, "ai.project.day", project.projectId);
  return { used: peek.used, limit, resetsAt: peek.resetsAt, guest: project.guest };
}

export function featureFor(spec: ProjectSpec, featureId: string): AiFeature | null | undefined {
  if (featureId === ASSISTANT_FEATURE_ID) return spec.assistant.enabled ? null : undefined;
  return spec.aiFeatures.find((feature) => feature.id === featureId);
}

export function featureInputMax(feature: AiFeature | null): number {
  return feature === null
    ? ASSISTANT_LIMITS.inputChars
    : Math.min(feature.inputMaxChars, AI_INPUT_MAX_CHARS);
}

function outputFits(
  feature: AiFeature | null,
  result: Extract<StudioAiResult, { ok: true }>,
): boolean {
  const parsed = AiOutputSchema.safeParse(result.output);
  if (!parsed.success) return false;
  const output = parsed.data;
  if (feature === null) return output.kind === "answer";
  if (output.kind !== feature.kind) return false;
  if (output.kind === "classify" && feature.kind === "classify")
    return feature.labels.includes(output.label);
  if (output.kind === "extract" && feature.kind === "extract")
    return Object.keys(output.fields).every((field) => feature.fields.includes(field));
  return true;
}

export function gatewayPreflight(request: Request, appOrigin: string): Response {
  const origin = cleanOrigin(request.headers.get("origin"));
  const method = request.headers.get("access-control-request-method");
  const headers = (request.headers.get("access-control-request-headers") ?? "")
    .split(",")
    .map((header) => header.trim().toLowerCase())
    .filter((header) => header !== "");
  const allowed =
    origin !== null &&
    origin !== appOrigin &&
    AiOriginSchema.safeParse(origin).success &&
    method === "POST" &&
    headers.every((header) => header === "content-type");
  if (!allowed)
    return new Response(null, {
      status: 403,
      headers: { "Cache-Control": "no-store", Vary: "Origin" },
    });
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "POST",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Max-Age": String(AI_PREFLIGHT_MAX_AGE_SECONDS),
      "Cache-Control": "no-store",
      Vary: "Origin",
    },
  });
}

export interface StudioAiGateway extends AiGateway {
  decide(request: AiGatewayRequest, context: GatewayRequestContext): Promise<GatewayOutcome>;
  serve(
    request: Request,
    address: string,
  ): Promise<{ response: Response; outcome: GatewayOutcome }>;
  preflight(request: Request): Response;
}

export function createStudioAiGateway(deps: StudioAiGatewayDeps): StudioAiGateway {
  const clock = deps.now ?? (() => new Date());

  const outcome = (
    body: AiGatewayResponse,
    extra: Partial<Omit<GatewayOutcome, "body">> = {},
  ): GatewayOutcome => ({
    body,
    guard: extra.guard ?? null,
    allowOrigin: extra.allowOrigin ?? null,
    modelCalled: extra.modelCalled ?? false,
    quota: extra.quota ?? null,
  });

  const refuse = (refusal: Refusal, allowOrigin: string | null = null): GatewayOutcome =>
    outcome(gatewayError(refusal.code, refusal.message), { guard: refusal.guard, allowOrigin });

  async function resolve(
    credential: AiCredential,
    context: GatewayRequestContext,
  ): Promise<Resolved | Refusal> {
    const origin = cleanOrigin(context.origin);
    if (credential.via === "key") {
      if (origin === null || !AiOriginSchema.safeParse(origin).success)
        return { code: "origin_not_allowed", guard: "gateway:origin" };
      const { prefix, keyHash } = aiKeyLookup(credential.key);
      const key = await deps.reader.resolveAiKey(prefix, keyHash);
      if (key === null) return { code: "credential_invalid", guard: "gateway:credential" };
      if (!key.origins.includes(origin))
        return { code: "origin_not_allowed", guard: "gateway:origin" };
      return {
        source: {
          projectId: key.projectId,
          workspaceId: key.workspaceId,
          guest: key.guest,
          spec: key.spec,
        },
        subject: `key:${key.keyId}`,
        allowOrigin: origin,
      };
    }
    if (
      context.secFetchSite !== AI_RELAY_REQUIREMENTS.secFetchSite ||
      origin !== deps.appOrigin ||
      mediaType(context.contentType) !== AI_RELAY_REQUIREMENTS.contentType
    )
      return { code: "origin_not_allowed", guard: "gateway:relay", message: RELAY_MESSAGE };
    if (credential.via === "preview") {
      const preview = await deps.resolvePreview(credential.token, context.now);
      return preview === null
        ? { code: "credential_invalid", guard: "gateway:credential" }
        : { source: preview, subject: `preview:${preview.projectId}`, allowOrigin: null };
    }
    const hosted = await deps.reader.resolvePublication(credential.slug);
    if (hosted === null) return { code: "credential_invalid", guard: "gateway:credential" };
    return {
      source: {
        projectId: hosted.publication.projectId,
        workspaceId: hosted.workspaceId,
        guest: hosted.guest,
        spec: hosted.spec,
      },
      subject: `link:${hosted.publication.id}`,
      allowOrigin: null,
    };
  }

  async function decide(
    request: AiGatewayRequest,
    context: GatewayRequestContext,
  ): Promise<GatewayOutcome> {
    const resolved = await resolve(request.credential, context);
    if (!("source" in resolved)) return refuse(resolved);
    const { source, allowOrigin } = resolved;
    const feature = featureFor(source.spec, request.featureId);
    if (feature === undefined)
      return refuse({ code: "feature_unknown", guard: "gateway:feature" }, allowOrigin);
    const max = featureInputMax(feature);
    if (request.input.length > max)
      return refuse(
        {
          code: "input_too_long",
          guard: "gateway:input",
          message: `This feature accepts up to ${max.toLocaleString("en")} characters.`,
        },
        allowOrigin,
      );
    const takes = aiQuotaTakes({
      credentialSubject: resolved.subject,
      address: context.ip,
      projectId: source.projectId,
      guest: source.guest,
    });
    const batch = await deps.quotas.takeAll(takes);
    if (!batch.allowed) {
      const refused = batch.refused;
      const shared = refused !== null && SHARED_QUOTA_SCOPES.includes(refused.scope);
      const retry = refused === null ? 60 : retryAfterSeconds(refused, context.now.getTime());
      return outcome(
        gatewayError(
          shared ? "at_capacity" : "quota_exhausted",
          shared || refused === null
            ? MESSAGES[shared ? "at_capacity" : "quota_exhausted"]
            : (QUOTA_MESSAGES[refused.scope] ?? MESSAGES.quota_exhausted),
          retry,
        ),
        {
          guard: shared ? "gateway:quota-shared" : "gateway:quota-narrow",
          allowOrigin,
          quota: batch.decisions,
        },
      );
    }
    const project = batch.decisions.find((decision) => decision.scope === "ai.project.day");
    const remainingToday = project === undefined ? 0 : Math.max(0, project.limit - project.used);
    const result = await deps.run({ spec: source.spec, feature, input: request.input });
    const called = { modelCalled: true, allowOrigin, quota: batch.decisions };
    if (!result.ok)
      return outcome(
        gatewayError(
          result.code,
          MESSAGES[result.code],
          result.code === "at_capacity" ? 30 : undefined,
        ),
        {
          ...called,
          guard: result.code === "output_invalid" ? "gateway:output" : "gateway:model",
        },
      );
    if (!outputFits(feature, result))
      return outcome(gatewayError("output_invalid"), { ...called, guard: "gateway:output" });
    return outcome(
      {
        ok: true,
        featureId: request.featureId,
        output: result.output,
        servedBy: result.servedBy,
        remainingToday,
      },
      called,
    );
  }

  async function serve(
    request: Request,
    address: string,
  ): Promise<{ response: Response; outcome: GatewayOutcome }> {
    const finish = (result: GatewayOutcome) => ({
      response: gatewayResponse(result.body, result.allowOrigin),
      outcome: result,
    });
    const contentType = request.headers.get("content-type");
    if (mediaType(contentType) !== AI_RELAY_REQUIREMENTS.contentType)
      return finish(
        refuse({
          code: "invalid_request",
          guard: "gateway:content-type",
          message: "Send the request as application/json.",
        }),
      );
    const text = await readCapped(request);
    if (text === null) return finish(refuse({ code: "invalid_request", guard: "gateway:body" }));
    let json: unknown;
    try {
      json = JSON.parse(text) as unknown;
    } catch {
      return finish(refuse({ code: "invalid_request", guard: "gateway:body" }));
    }
    const parsed = AiGatewayRequestSchema.safeParse(json);
    if (!parsed.success)
      return finish(
        inputTooLong(parsed.error)
          ? refuse({
              code: "input_too_long",
              guard: "gateway:input",
              message: `The text is longer than ${AI_INPUT_MAX_CHARS.toLocaleString("en")} characters.`,
            })
          : refuse({ code: "invalid_request", guard: "gateway:schema" }),
      );
    const result = await decide(parsed.data, {
      origin: request.headers.get("origin"),
      secFetchSite: request.headers.get("sec-fetch-site"),
      contentType,
      ip: address,
      now: clock(),
    });
    return finish(result);
  }

  return {
    decide,
    serve,
    preflight: (request) => gatewayPreflight(request, deps.appOrigin),
    async handle(request, context) {
      const parsed = AiGatewayRequestSchema.safeParse(request);
      if (!parsed.success) return gatewayError("invalid_request");
      return (await decide(parsed.data, context)).body;
    },
  };
}
