import { z } from "zod";

import { type ApiErrorCode } from "./errors";
import {
  API_BASE_PATH,
  ApprovePlanRequestSchema,
  ArtifactListSchema,
  ArtifactParamsSchema,
  ArtifactSchema,
  AssistantIdParamsSchema,
  AssistantListSchema,
  ChatAnswerSchema,
  ChatRequestSchema,
  CreateRunRequestSchema,
  DeletedSchema,
  ModelCredentialIdParamsSchema,
  ModelCredentialTestSchema,
  ModelSettingsRequestSchema,
  ModelsOverviewSchema,
  SavedModelCredentialSchema,
  SaveModelCredentialRequestSchema,
  ListAssistantsQuerySchema,
  ListRunEventsQuerySchema,
  ListRunsQuerySchema,
  MISSION_IDS,
  MISSION_INPUT_RULES,
  PlanDecisionResultSchema,
  RejectPlanRequestSchema,
  RunEventPageSchema,
  RunIdParamsSchema,
  RunListSchema,
  RunSchema,
} from "./schemas";
import {
  ActivateEmbedRequestSchema,
  ChangeStudioProjectRequestSchema,
  CreateEmbedRequestSchema,
  CreateStudioProjectRequestSchema,
  EmbedIdParamsSchema,
  EmbedListSchema,
  EmbedResourceSchema,
  ListStudioFilesQuerySchema,
  StudioFilesSchema,
  StudioProjectIdParamsSchema,
  StudioProjectSchema,
  StudioStartedSchema,
  StudioVersionListSchema,
  UpdateEmbedOriginsRequestSchema,
} from "./studio";

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export const OPERATION_TAGS = [
  { name: "Runs", description: "Start missions and follow them to their deliverable." },
  { name: "Events", description: "The append-only log every run view is derived from." },
  { name: "Plans", description: "Decide the plan a run proposes before it starts working." },
  { name: "Artifacts", description: "Deliverables, source snapshots and intermediate results." },
  { name: "Assistants", description: "Assistants built by build-agent runs." },
  {
    name: "Models",
    description: "Saved model keys for any provider, which model each role uses, and spend caps.",
  },
  {
    name: "Studio",
    description: "Build websites and web apps as governed runs, change them and read their files.",
  },
  {
    name: "Embeds",
    description:
      "Put a Studio build on sites you list with one script tag. Static builds are scanned and approved by the owner first.",
  },
  { name: "Meta", description: "This document." },
] as const;
export type OperationTag = (typeof OPERATION_TAGS)[number]["name"];

export interface OperationSpec<
  Params extends z.ZodObject | undefined = z.ZodObject | undefined,
  Query extends z.ZodObject | undefined = z.ZodObject | undefined,
  Body extends z.ZodType | undefined = z.ZodType | undefined,
  Result extends z.ZodType = z.ZodType,
> {
  method: HttpMethod;
  path: string;
  tag: OperationTag;
  summary: string;
  description: string;
  params: Params;
  query: Query;
  body: Body;
  bodyRequired: boolean;
  maxBodyBytes: number;
  response: Result;
  status: 200 | 201 | 202;
  errors: readonly ApiErrorCode[];
  authenticated: boolean;
  idempotencyKey: boolean;
  eventStream: string | null;
}

function operation<
  Params extends z.ZodObject | undefined,
  Query extends z.ZodObject | undefined,
  Body extends z.ZodType | undefined,
  Result extends z.ZodType,
>(spec: OperationSpec<Params, Query, Body, Result>): OperationSpec<Params, Query, Body, Result> {
  return spec;
}

const SMALL_BODY_BYTES = 8 * 1024;
const CHAT_BODY_BYTES = 64 * 1024;
const STUDIO_BODY_BYTES = 16 * 1024;

const missionTable = MISSION_IDS.map((id) => {
  const rule = MISSION_INPUT_RULES[id];
  const optional = rule.optional.length === 0 ? "" : `; optional ${rule.optional.join(", ")}`;
  const parent = rule.acceptsParentRun ? "; takes parentRunId" : "";
  return `- \`${id}\` (${rule.title}): needs ${rule.required.join(", ")}${optional}${parent}`;
}).join("\n");

export const OpenApiDocumentSchema = z
  .record(z.string(), z.unknown())
  .describe("An OpenAPI 3.1 document.");

export const OPERATIONS = {
  createRun: operation({
    method: "POST",
    path: "/runs",
    tag: "Runs",
    summary: "Start a run",
    description: `Starts a mission. The run begins planning at once and, unless the workspace approves plans automatically, then waits for its plan to be approved.\n\n${missionTable}\n\nRuns count against the workspace's hourly run quota; when it is used up the answer is 429 with Retry-After.`,
    params: undefined,
    query: undefined,
    body: CreateRunRequestSchema,
    bodyRequired: true,
    maxBodyBytes: SMALL_BODY_BYTES,
    response: RunSchema,
    status: 201,
    errors: ["invalid_request", "invalid_json", "invalid_url", "unsupported_media_type"],
    authenticated: true,
    idempotencyKey: true,
    eventStream: null,
  }),
  listRuns: operation({
    method: "GET",
    path: "/runs",
    tag: "Runs",
    summary: "List runs",
    description:
      "The workspace's runs, newest first. Follow nextCursor until it is null to read them all.",
    params: undefined,
    query: ListRunsQuerySchema,
    body: undefined,
    bodyRequired: false,
    maxBodyBytes: 0,
    response: RunListSchema,
    status: 200,
    errors: ["invalid_request"],
    authenticated: true,
    idempotencyKey: false,
    eventStream: null,
  }),
  getRun: operation({
    method: "GET",
    path: "/runs/{runId}",
    tag: "Runs",
    summary: "Get a run",
    description:
      "Status, steps, artifacts, the plan or approvals it is waiting for and, once it completed, the deliverable. An Autopilot run also lists its child runs.",
    params: RunIdParamsSchema,
    query: undefined,
    body: undefined,
    bodyRequired: false,
    maxBodyBytes: 0,
    response: RunSchema,
    status: 200,
    errors: ["not_found"],
    authenticated: true,
    idempotencyKey: false,
    eventStream: null,
  }),
  cancelRun: operation({
    method: "POST",
    path: "/runs/{runId}/cancel",
    tag: "Runs",
    summary: "Cancel a run",
    description:
      "Stops a run that has not finished. The run ends as `failed` with error code `cancelled`; an Autopilot run also cancels its open children.",
    params: RunIdParamsSchema,
    query: undefined,
    body: undefined,
    bodyRequired: false,
    maxBodyBytes: SMALL_BODY_BYTES,
    response: RunSchema,
    status: 200,
    errors: ["not_found", "run_finished"],
    authenticated: true,
    idempotencyKey: true,
    eventStream: null,
  }),
  listRunEvents: operation({
    method: "GET",
    path: "/runs/{runId}/events",
    tag: "Events",
    summary: "Read a run's events",
    description:
      "JSON by default: pages in sequence order, continued with `after`. Poll until `terminal` is true and `hasMore` is false.",
    params: RunIdParamsSchema,
    query: ListRunEventsQuerySchema,
    body: undefined,
    bodyRequired: false,
    maxBodyBytes: 0,
    response: RunEventPageSchema,
    status: 200,
    errors: ["invalid_request", "not_found"],
    authenticated: true,
    idempotencyKey: false,
    eventStream:
      "Sent when the request has `Accept: text/event-stream`. Stored events after `after` (or the `Last-Event-ID` header) are replayed, then new ones follow live. Each run event is one message: `id` is its sequence, `event` its type and `data` the RunEvent as JSON. Control messages: `stream.replay` (how many stored events follow), `stream.live`, `stream.end` (the run is finished) and `stream.error`. The stream closes after the terminal event or when the server's time limit is reached; reconnect with the last sequence. A finished run with nothing after `after` answers 204.",
  }),
  approvePlan: operation({
    method: "POST",
    path: "/runs/{runId}/plan/approve",
    tag: "Plans",
    summary: "Approve the proposed plan",
    description:
      "Approves the plan as proposed, so the run starts working. Editing a plan before approving it is done in the web app.",
    params: RunIdParamsSchema,
    query: undefined,
    body: ApprovePlanRequestSchema,
    bodyRequired: false,
    maxBodyBytes: SMALL_BODY_BYTES,
    response: PlanDecisionResultSchema,
    status: 200,
    errors: [
      "invalid_request",
      "invalid_json",
      "unsupported_media_type",
      "forbidden",
      "not_found",
      "run_finished",
      "no_pending_plan",
    ],
    authenticated: true,
    idempotencyKey: true,
    eventStream: null,
  }),
  rejectPlan: operation({
    method: "POST",
    path: "/runs/{runId}/plan/reject",
    tag: "Plans",
    summary: "Reject the proposed plan",
    description: "Rejects the plan; the run stops as failed with error code `plan_rejected`.",
    params: RunIdParamsSchema,
    query: undefined,
    body: RejectPlanRequestSchema,
    bodyRequired: false,
    maxBodyBytes: SMALL_BODY_BYTES,
    response: PlanDecisionResultSchema,
    status: 200,
    errors: [
      "invalid_request",
      "invalid_json",
      "unsupported_media_type",
      "forbidden",
      "not_found",
      "run_finished",
      "no_pending_plan",
    ],
    authenticated: true,
    idempotencyKey: true,
    eventStream: null,
  }),
  listArtifacts: operation({
    method: "GET",
    path: "/runs/{runId}/artifacts",
    tag: "Artifacts",
    summary: "List a run's artifacts",
    description: "References to everything the run has produced so far, without content.",
    params: RunIdParamsSchema,
    query: undefined,
    body: undefined,
    bodyRequired: false,
    maxBodyBytes: 0,
    response: ArtifactListSchema,
    status: 200,
    errors: ["not_found"],
    authenticated: true,
    idempotencyKey: false,
    eventStream: null,
  }),
  getArtifact: operation({
    method: "GET",
    path: "/runs/{runId}/artifacts/{artifactId}",
    tag: "Artifacts",
    summary: "Get an artifact",
    description: "One artifact with its content, at its latest version.",
    params: ArtifactParamsSchema,
    query: undefined,
    body: undefined,
    bodyRequired: false,
    maxBodyBytes: 0,
    response: ArtifactSchema,
    status: 200,
    errors: ["invalid_request", "not_found"],
    authenticated: true,
    idempotencyKey: false,
    eventStream: null,
  }),
  listAssistants: operation({
    method: "GET",
    path: "/assistants",
    tag: "Assistants",
    summary: "List assistants",
    description: "The assistants this workspace has built, newest first.",
    params: undefined,
    query: ListAssistantsQuerySchema,
    body: undefined,
    bodyRequired: false,
    maxBodyBytes: 0,
    response: AssistantListSchema,
    status: 200,
    errors: ["invalid_request"],
    authenticated: true,
    idempotencyKey: false,
    eventStream: null,
  }),
  chatWithAssistant: operation({
    method: "POST",
    path: "/assistants/{assistantId}/chat",
    tag: "Assistants",
    summary: "Ask an assistant",
    description:
      "Answers one question from the assistant's sources, with citations. Nothing is stored between calls: send earlier turns in `history`. Questions count against the workspace's hourly question quota.",
    params: AssistantIdParamsSchema,
    query: undefined,
    body: ChatRequestSchema,
    bodyRequired: true,
    maxBodyBytes: CHAT_BODY_BYTES,
    response: ChatAnswerSchema,
    status: 200,
    errors: [
      "invalid_request",
      "invalid_json",
      "unsupported_media_type",
      "payload_too_large",
      "not_found",
      "unavailable",
    ],
    authenticated: true,
    idempotencyKey: true,
    eventStream:
      "Sent when the request has `Accept: text/event-stream`: `delta` messages with answer text, `citation` messages, an optional `refusal`, then `done` with the full answer. Idempotency-Key cannot be combined with a streamed answer.",
  }),
  listModelCredentials: operation({
    method: "GET",
    path: "/model-credentials",
    tag: "Models",
    summary: "List saved model keys",
    description:
      "The workspace's saved model keys (never their values), which model each role uses, the free-models switches and the spend caps.",
    params: undefined,
    query: undefined,
    body: undefined,
    bodyRequired: false,
    maxBodyBytes: 0,
    response: ModelsOverviewSchema,
    status: 200,
    errors: ["not_found"],
    authenticated: true,
    idempotencyKey: false,
    eventStream: null,
  }),
  createModelCredential: operation({
    method: "POST",
    path: "/model-credentials",
    tag: "Models",
    summary: "Save a model key",
    description:
      "Seals the key on the server, checks it against the provider with one cheap request and answers with the result and the models the key can see. Any provider in the catalogue and any OpenAI-compatible endpoint is accepted.",
    params: undefined,
    query: undefined,
    body: SaveModelCredentialRequestSchema,
    bodyRequired: true,
    maxBodyBytes: SMALL_BODY_BYTES,
    response: SavedModelCredentialSchema,
    status: 201,
    errors: [
      "invalid_request",
      "invalid_json",
      "unsupported_media_type",
      "forbidden",
      "not_found",
      "unavailable",
    ],
    authenticated: true,
    idempotencyKey: true,
    eventStream: null,
  }),
  testModelCredential: operation({
    method: "POST",
    path: "/model-credentials/{credentialId}/test",
    tag: "Models",
    summary: "Check a saved model key",
    description: "Checks the saved key against its provider again and stores the result.",
    params: ModelCredentialIdParamsSchema,
    query: undefined,
    body: undefined,
    bodyRequired: false,
    maxBodyBytes: SMALL_BODY_BYTES,
    response: ModelCredentialTestSchema,
    status: 200,
    errors: ["forbidden", "not_found", "unavailable"],
    authenticated: true,
    idempotencyKey: true,
    eventStream: null,
  }),
  deleteModelCredential: operation({
    method: "DELETE",
    path: "/model-credentials/{credentialId}",
    tag: "Models",
    summary: "Delete a saved model key",
    description: "Deletes the key and every role that used it.",
    params: ModelCredentialIdParamsSchema,
    query: undefined,
    body: undefined,
    bodyRequired: false,
    maxBodyBytes: 0,
    response: DeletedSchema,
    status: 200,
    errors: ["forbidden", "not_found"],
    authenticated: true,
    idempotencyKey: false,
    eventStream: null,
  }),
  setModelSettings: operation({
    method: "PUT",
    path: "/model-credentials/settings",
    tag: "Models",
    summary: "Choose models and caps",
    description:
      "Sets which saved model each role uses (up to three each, tried in order), whether failures fall back to the free models, the switch that puts the whole workspace back on the free models, and the per-run and per-month spend caps.",
    params: undefined,
    query: undefined,
    body: ModelSettingsRequestSchema,
    bodyRequired: true,
    maxBodyBytes: SMALL_BODY_BYTES,
    response: ModelsOverviewSchema,
    status: 200,
    errors: ["invalid_request", "invalid_json", "unsupported_media_type", "forbidden", "not_found"],
    authenticated: true,
    idempotencyKey: false,
    eventStream: null,
  }),
  createStudioProject: operation({
    method: "POST",
    path: "/studio/projects",
    tag: "Studio",
    summary: "Start a Studio build",
    description:
      "Creates a project and starts the run that builds its first version. Answers 202 at once: follow `runId` with the Runs operations, then read the project. Builds count against the workspace's Studio quotas.",
    params: undefined,
    query: undefined,
    body: CreateStudioProjectRequestSchema,
    bodyRequired: true,
    maxBodyBytes: STUDIO_BODY_BYTES,
    response: StudioStartedSchema,
    status: 202,
    errors: [
      "invalid_request",
      "invalid_json",
      "unsupported_media_type",
      "payload_too_large",
      "forbidden",
      "not_found",
      "limit_reached",
      "storage_full",
      "unavailable",
    ],
    authenticated: true,
    idempotencyKey: true,
    eventStream: null,
  }),
  getStudioProject: operation({
    method: "GET",
    path: "/studio/projects/{projectId}",
    tag: "Studio",
    summary: "Get a Studio project",
    description: "The project, its head version and the build running now, if any.",
    params: StudioProjectIdParamsSchema,
    query: undefined,
    body: undefined,
    bodyRequired: false,
    maxBodyBytes: 0,
    response: StudioProjectSchema,
    status: 200,
    errors: ["invalid_request", "not_found", "unavailable"],
    authenticated: true,
    idempotencyKey: false,
    eventStream: null,
  }),
  changeStudioProject: operation({
    method: "POST",
    path: "/studio/projects/{projectId}/changes",
    tag: "Studio",
    summary: "Change a Studio project",
    description:
      "Starts the run that makes the next immutable version from a plain-language change. Earlier versions stay available.",
    params: StudioProjectIdParamsSchema,
    query: undefined,
    body: ChangeStudioProjectRequestSchema,
    bodyRequired: true,
    maxBodyBytes: STUDIO_BODY_BYTES,
    response: StudioStartedSchema,
    status: 202,
    errors: [
      "invalid_request",
      "invalid_json",
      "unsupported_media_type",
      "payload_too_large",
      "forbidden",
      "not_found",
      "conflict",
      "limit_reached",
      "storage_full",
      "unavailable",
    ],
    authenticated: true,
    idempotencyKey: true,
    eventStream: null,
  }),
  listStudioVersions: operation({
    method: "GET",
    path: "/studio/projects/{projectId}/versions",
    tag: "Studio",
    summary: "List a project's versions",
    description: "Every version of the project, newest first.",
    params: StudioProjectIdParamsSchema,
    query: undefined,
    body: undefined,
    bodyRequired: false,
    maxBodyBytes: 0,
    response: StudioVersionListSchema,
    status: 200,
    errors: ["invalid_request", "not_found", "unavailable"],
    authenticated: true,
    idempotencyKey: false,
    eventStream: null,
  }),
  listStudioFiles: operation({
    method: "GET",
    path: "/studio/projects/{projectId}/files",
    tag: "Studio",
    summary: "Read a version's files",
    description:
      "The exact files of one version with their SHA-256 hashes: the rendered site for a kit project, the source for a code project.",
    params: StudioProjectIdParamsSchema,
    query: ListStudioFilesQuerySchema,
    body: undefined,
    bodyRequired: false,
    maxBodyBytes: 0,
    response: StudioFilesSchema,
    status: 200,
    errors: ["invalid_request", "not_found", "conflict", "unavailable"],
    authenticated: true,
    idempotencyKey: false,
    eventStream: null,
  }),
  createEmbed: operation({
    method: "POST",
    path: "/studio/projects/{projectId}/embeds",
    tag: "Embeds",
    summary: "Create an embed",
    description:
      "A static embed pins one version of a kit or Vite build. Delegate scans the exact files and the owner approves them in the web app; until then it is `pending` and shows nothing. A deployment embed frames your own https deployment and is active at once. Each project has at most 5 embeds, each embed at most 10 sites.",
    params: StudioProjectIdParamsSchema,
    query: undefined,
    body: CreateEmbedRequestSchema,
    bodyRequired: true,
    maxBodyBytes: SMALL_BODY_BYTES,
    response: EmbedResourceSchema,
    status: 201,
    errors: [
      "invalid_request",
      "invalid_json",
      "unsupported_media_type",
      "not_found",
      "limit_reached",
      "static_only",
      "deployment_url_invalid",
      "deployment_url_private",
      "deployment_url_not_https",
      "storage_full",
      "unavailable",
    ],
    authenticated: true,
    idempotencyKey: true,
    eventStream: null,
  }),
  listEmbeds: operation({
    method: "GET",
    path: "/studio/projects/{projectId}/embeds",
    tag: "Embeds",
    summary: "List a project's embeds",
    description: "Every embed of the project with its status, sites and snippet.",
    params: StudioProjectIdParamsSchema,
    query: undefined,
    body: undefined,
    bodyRequired: false,
    maxBodyBytes: 0,
    response: EmbedListSchema,
    status: 200,
    errors: ["invalid_request", "not_found", "unavailable"],
    authenticated: true,
    idempotencyKey: false,
    eventStream: null,
  }),
  getEmbed: operation({
    method: "GET",
    path: "/embeds/{embedId}",
    tag: "Embeds",
    summary: "Get an embed",
    description: "The embed, its snippet and, for a static embed, its latest scan and approval.",
    params: EmbedIdParamsSchema,
    query: undefined,
    body: undefined,
    bodyRequired: false,
    maxBodyBytes: 0,
    response: EmbedResourceSchema,
    status: 200,
    errors: ["invalid_request", "not_found", "unavailable"],
    authenticated: true,
    idempotencyKey: false,
    eventStream: null,
  }),
  updateEmbedOrigins: operation({
    method: "PATCH",
    path: "/embeds/{embedId}",
    tag: "Embeds",
    summary: "Change an embed's sites",
    description:
      "Replaces the list of sites allowed to frame the embed. Sites taken off the list stop showing it within a minute.",
    params: EmbedIdParamsSchema,
    query: undefined,
    body: UpdateEmbedOriginsRequestSchema,
    bodyRequired: true,
    maxBodyBytes: SMALL_BODY_BYTES,
    response: EmbedResourceSchema,
    status: 200,
    errors: [
      "invalid_request",
      "invalid_json",
      "unsupported_media_type",
      "not_found",
      "embed_revoked",
      "unavailable",
    ],
    authenticated: true,
    idempotencyKey: false,
    eventStream: null,
  }),
  revokeEmbed: operation({
    method: "DELETE",
    path: "/embeds/{embedId}",
    tag: "Embeds",
    summary: "Remove an embed",
    description:
      "Removes the embed for good: every site shows nothing within a minute. Removing it again answers the same.",
    params: EmbedIdParamsSchema,
    query: undefined,
    body: undefined,
    bodyRequired: false,
    maxBodyBytes: 0,
    response: EmbedResourceSchema,
    status: 200,
    errors: ["not_found"],
    authenticated: true,
    idempotencyKey: false,
    eventStream: null,
  }),
  activateEmbed: operation({
    method: "POST",
    path: "/embeds/{embedId}/activation",
    tag: "Embeds",
    summary: "Update an embed to another version",
    description:
      "Starts a run that scans the files of another built version of the same project (the head when no version is named). The embed keeps its id, snippet and sites, and keeps showing the version it shows now until the owner approves the new files in the web app; if the scan blocks them or the owner declines, nothing changes.",
    params: EmbedIdParamsSchema,
    query: undefined,
    body: ActivateEmbedRequestSchema,
    bodyRequired: false,
    maxBodyBytes: SMALL_BODY_BYTES,
    response: EmbedResourceSchema,
    status: 202,
    errors: [
      "invalid_request",
      "invalid_json",
      "unsupported_media_type",
      "not_found",
      "conflict",
      "embed_revoked",
      "static_only",
      "rate_limited",
      "unavailable",
    ],
    authenticated: true,
    idempotencyKey: true,
    eventStream: null,
  }),
  getOpenApi: operation({
    method: "GET",
    path: "/openapi.json",
    tag: "Meta",
    summary: "This OpenAPI document",
    description: "Generated from the same schemas the server validates with. No token needed.",
    params: undefined,
    query: undefined,
    body: undefined,
    bodyRequired: false,
    maxBodyBytes: 0,
    response: OpenApiDocumentSchema,
    status: 200,
    errors: [],
    authenticated: false,
    idempotencyKey: false,
    eventStream: null,
  }),
} as const;

export type OperationId = keyof typeof OPERATIONS;
export const OPERATION_IDS = Object.keys(OPERATIONS) as OperationId[];

type SchemaOutput<T> = T extends z.ZodType ? z.output<T> : undefined;
type SchemaInput<T> = T extends z.ZodType ? z.input<T> : undefined;

export type OperationParams<Id extends OperationId> = SchemaOutput<
  (typeof OPERATIONS)[Id]["params"]
>;
export type OperationQuery<Id extends OperationId> = SchemaOutput<(typeof OPERATIONS)[Id]["query"]>;
export type OperationQueryInput<Id extends OperationId> = SchemaInput<
  (typeof OPERATIONS)[Id]["query"]
>;
export type OperationBody<Id extends OperationId> = SchemaOutput<(typeof OPERATIONS)[Id]["body"]>;
export type OperationBodyInput<Id extends OperationId> = SchemaInput<
  (typeof OPERATIONS)[Id]["body"]
>;
export type OperationResponse<Id extends OperationId> = z.output<
  (typeof OPERATIONS)[Id]["response"]
>;

export const COMMON_ERRORS: readonly ApiErrorCode[] = ["unauthorized", "rate_limited", "internal"];
export const IDEMPOTENCY_ERRORS: readonly ApiErrorCode[] = [
  "invalid_idempotency_key",
  "idempotency_in_progress",
  "idempotency_key_reused",
];

export function operationErrors(spec: OperationSpec): ApiErrorCode[] {
  return [
    ...new Set<ApiErrorCode>([
      ...spec.errors,
      ...(spec.authenticated ? COMMON_ERRORS : []),
      ...(spec.idempotencyKey ? IDEMPOTENCY_ERRORS : []),
    ]),
  ];
}

export function operationPath(
  spec: Pick<OperationSpec, "path">,
  params: Record<string, string> | undefined,
): string {
  const path = spec.path.replace(/\{(\w+)\}/g, (_match, name: string) => {
    const value = params?.[name];
    if (value === undefined || value === "") throw new Error(`Missing path parameter ${name}`);
    return encodeURIComponent(value);
  });
  return `${API_BASE_PATH}${path}`;
}
