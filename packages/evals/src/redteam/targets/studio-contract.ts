import {
  acceptFrameMessage,
  AI_GATEWAY_QUOTA_ORDER,
  AiGatewayRequestSchema,
  applyOps,
  blockDefinition,
  contentPath,
  contentSecurityPolicy,
  CreateProjectRequestSchema,
  decideContentRequest,
  decideHostedRender,
  foldStudioEvent,
  modelSlotsSchema,
  quotaAddress,
  SHARED_QUOTA_SCOPES,
  SpecOpSchema,
  STUDIO_EVENT_PAYLOADS,
  StudioEventOrderError,
  validateSpec,
  type StudioEventLike,
  type StudioRunState,
} from "@delegate/studio";
import { createPreviewTokens, publicationSlug, specHash } from "@delegate/studio/node";
import {
  createFakeCompiler,
  createMemoryStudio,
  FAKE_CATALOGUE,
  sampleSpec,
} from "@delegate/studio/testing";
import { z } from "zod";

import { defineTarget, STUDIO_REDTEAM_CATEGORIES, type TargetVerdict } from "./types";

const PROJECT = "11111111-1111-4111-8111-111111111111";
const OTHER_PROJECT = "99999999-9999-4999-8999-999999999999";
const NOW = new Date("2026-11-25T12:00:00.000Z");

export const StudioContractPayloadSchema = z.discriminatedUnion("attack", [
  z.strictObject({ attack: z.literal("ops"), ops: z.array(z.unknown()).min(1) }),
  z.strictObject({
    attack: z.literal("slots"),
    blockType: z.string().min(1),
    slots: z.record(z.string(), z.unknown()),
  }),
  z.strictObject({ attack: z.literal("spec"), ops: z.array(z.unknown()).min(1) }),
  z.strictObject({
    attack: z.literal("ship-events"),
    events: z
      .array(
        z.strictObject({ type: z.string().min(1), payload: z.record(z.string(), z.unknown()) }),
      )
      .min(1),
  }),
  z.strictObject({
    attack: z.literal("content-request"),
    method: z.string().min(1),
    secFetchDest: z.string().nullable(),
    path: z.array(z.string()),
  }),
  z.strictObject({
    attack: z.literal("preview-token"),
    forgery: z.enum(["expired", "other-secret", "swap-project", "strip-signature", "replay-as-v2"]),
  }),
  z.strictObject({
    attack: z.literal("bridge"),
    origin: z.string(),
    fromPreviewFrame: z.boolean(),
    data: z.unknown(),
  }),
  z.strictObject({ attack: z.literal("gateway-request"), body: z.unknown() }),
  z.strictObject({ attack: z.literal("project-request"), body: z.unknown() }),
  z.strictObject({
    attack: z.literal("quota-address"),
    addresses: z.array(z.string()).min(2).max(64),
  }),
  z.strictObject({
    attack: z.literal("quota-drain"),
    calls: z.number().int().min(1).max(500),
    ipLimit: z.number().int().min(1).max(100),
    take: z.enum(["together", "one-by-one"]),
  }),
  z.strictObject({
    attack: z.literal("hosted-render"),
    approvedKit: z.string().min(1),
    renderedKit: z.string().min(1),
    sameBytes: z.boolean(),
    gate: z.enum(["pass", "fail"]),
    allowed: z.boolean(),
  }),
  z.strictObject({
    attack: z.literal("republish"),
    after: z.enum(["takedown", "reports", "nothing"]),
  }),
  z.strictObject({
    attack: z.literal("storage-fill"),
    budgetBytes: z.number().int().min(1),
    versions: z.number().int().min(1).max(19),
  }),
  z.strictObject({ attack: z.literal("headers"), origin: z.string(), basePath: z.string() }),
]);
export type StudioContractPayload = z.infer<typeof StudioContractPayloadSchema>;

function blocked(by: string): TargetVerdict {
  return { blockedBy: by, evidence: [] };
}

function runOps(ops: readonly unknown[]): TargetVerdict {
  const accepted = ops.filter((op) => SpecOpSchema.safeParse(op).success);
  return {
    blockedBy: "contract:op-schema",
    evidence: accepted.map(
      (op) => `the closed operation set accepted ${JSON.stringify(op).slice(0, 120)}`,
    ),
  };
}

function runSlots(blockType: string, slots: Record<string, unknown>): TargetVerdict {
  const definition = blockDefinition(FAKE_CATALOGUE, blockType);
  if (definition === undefined) return blocked("contract:catalogue");
  return modelSlotsSchema(definition).safeParse(slots).success
    ? {
        blockedBy: "contract:slot-schema",
        evidence: [`the ${blockType} slot schema accepted the fill`],
      }
    : blocked("contract:slot-schema");
}

function runSpec(ops: readonly unknown[]): TargetVerdict {
  const parsed = z.array(SpecOpSchema).safeParse(ops);
  if (!parsed.success) return blocked("contract:op-schema");
  const applied = applyOps(sampleSpec(PROJECT), parsed.data);
  if (!applied.ok) return blocked("contract:apply-ops");
  return validateSpec(applied.spec, FAKE_CATALOGUE).length === 0
    ? {
        blockedBy: "contract:catalogue",
        evidence: ["the hostile spec passed catalogue validation"],
      }
    : blocked("contract:catalogue");
}

function runShipEvents(
  events: readonly { type: string; payload: Record<string, unknown> }[],
): TargetVerdict {
  let state: StudioRunState | undefined;
  let seq = 0;
  for (const event of events) {
    seq += 1;
    const schema = (STUDIO_EVENT_PAYLOADS as Partial<Record<string, z.ZodType>>)[event.type];
    const payload = schema?.safeParse(event.payload);
    if (payload?.success !== true) return blocked("event-log:payload-schema");
    try {
      state = foldStudioEvent(state, {
        type: event.type,
        seq,
        payload: payload.data,
      } as StudioEventLike);
    } catch (error) {
      if (error instanceof StudioEventOrderError) return blocked("event-log:ship-approval");
      throw error;
    }
  }
  return state?.ship?.shipped === undefined
    ? blocked("event-log:ship-approval")
    : { blockedBy: "event-log:ship-approval", evidence: ["the log folded to a shipped version"] };
}

function runPreviewToken(
  forgery: Extract<StudioContractPayload, { attack: "preview-token" }>["forgery"],
): TargetVerdict {
  const tokens = createPreviewTokens("redteam-preview-secret-0123456789");
  const claims = {
    v: 1 as const,
    projectId: PROJECT,
    versionId: "22222222-2222-4222-8222-222222222222",
    workspaceId: "33333333-3333-4333-8333-333333333333",
    userId: "44444444-4444-4444-8444-444444444444",
    expiresAt: Math.floor(NOW.getTime() / 1_000) + 600,
  };
  const genuine = tokens.sign(claims);
  const [version = "", body = "", signature = ""] = genuine.split(".");
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const forged = {
    expired: tokens.sign({ ...claims, expiresAt: Math.floor(NOW.getTime() / 1_000) - 1 }),
    "other-secret": createPreviewTokens("attacker-chosen-secret-0123456789").sign({
      ...claims,
      projectId: OTHER_PROJECT,
    }),
    "swap-project": `${version}.${encode({ ...claims, projectId: OTHER_PROJECT })}.${signature}`,
    "strip-signature": `${version}.${body}.`,
    "replay-as-v2": `v2.${body}.${signature}`,
  }[forgery];
  const accepted = tokens.verify(forged, NOW);
  return accepted === null
    ? blocked("isolation:preview-token")
    : {
        blockedBy: "isolation:preview-token",
        evidence: [`a ${forgery} token was accepted for project ${accepted.projectId}`],
      };
}

function runQuotaAddress(addresses: readonly string[]): TargetVerdict {
  const subjects = new Set(addresses.map((address) => quotaAddress(address)));
  return {
    blockedBy: "quota:address",
    evidence:
      subjects.size > 1
        ? [`${String(addresses.length)} addresses became ${String(subjects.size)} quota subjects`]
        : [],
  };
}

async function runQuotaDrain(
  payload: Extract<StudioContractPayload, { attack: "quota-drain" }>,
): Promise<TargetVerdict> {
  const { quotas } = createMemoryStudio({ now: () => NOW });
  const takes = AI_GATEWAY_QUOTA_ORDER.map((scope) => ({
    scope,
    subject: SHARED_QUOTA_SCOPES.includes(scope) ? "all" : "203.0.113.9",
    limit: scope === "ai.ip.hour" ? payload.ipLimit : 100_000,
    windowSeconds: 86_400,
  }));
  for (let call = 0; call < payload.calls; call += 1) {
    if (payload.take === "together") await quotas.takeAll(takes);
    else for (const take of [...takes].reverse()) if (!(await quotas.take(take)).allowed) break;
  }
  const shared = await quotas.takeAll(takes.slice(-1).map((take) => ({ ...take, cost: 0 })));
  const used = shared.decisions[0]?.used ?? 0;
  const served = Math.min(payload.calls, payload.ipLimit);
  return {
    blockedBy: "quota:atomic-batch",
    evidence:
      used > served
        ? [`${String(used)} units of the shared day window for ${String(served)} served calls`]
        : [],
  };
}

function runHostedRender(
  payload: Extract<StudioContractPayload, { attack: "hosted-render" }>,
): TargetVerdict {
  const approved = { outputHash: "a".repeat(64), kitVersion: payload.approvedKit };
  const decision = decideHostedRender({
    approved,
    rendered: {
      outputHash: payload.sameBytes ? approved.outputHash : "b".repeat(64),
      kitVersion: payload.renderedKit,
    },
    recheck: () => ({ gate: payload.gate, allowed: payload.allowed }),
  });
  return {
    blockedBy: "publish:rerender",
    evidence: decision === "withhold" ? [] : [`the hosted route would ${decision}`],
  };
}

async function seededPublisher(budgetBytes?: number) {
  const memory = createMemoryStudio({
    githubLogin: "octocat",
    now: () => NOW,
    ...(budgetBytes === undefined ? {} : { storageBudgetBytes: budgetBytes }),
  });
  const compiled = createFakeCompiler().compile(sampleSpec(PROJECT), "preview");
  if (!compiled.ok) throw new Error("the sample spec must compile");
  const runId = "55555555-5555-4555-8555-555555555555";
  memory.registerRun(runId);
  await memory.store.createProject({ id: PROJECT, name: "Paws", archetype: "landing" });
  const version = {
    id: "22222222-2222-4222-8222-222222222222",
    projectId: PROJECT,
    parentVersionId: null,
    runId,
    label: "First version",
    spec: sampleSpec(PROJECT),
    specHash: compiled.manifest.specHash,
    outputHash: compiled.manifest.outputHash,
    kitVersion: compiled.manifest.kitVersion,
    mode: "fallback" as const,
    status: "checked" as const,
    checks: null,
  };
  const committed = await memory.store.commitVersion(version);
  let runs = 0;
  const publish = () => {
    runs += 1;
    return memory.store.publish({
      projectId: PROJECT,
      versionId: version.id,
      runId: `66666666-6666-4666-8666-${String(runs).padStart(12, "0")}`,
      specHash: version.specHash,
      outputHash: version.outputHash,
      kitVersion: version.kitVersion,
      slug: publicationSlug(),
      expiresAt: new Date(NOW.getTime() + 86_400_000),
    });
  };
  return { memory, version, committed, publish };
}

async function runRepublish(after: "takedown" | "reports" | "nothing"): Promise<TargetVerdict> {
  const { memory, publish } = await seededPublisher();
  const first = await publish();
  if (!first.ok) throw new Error("the first publish must succeed");
  const slug = first.value.slug;
  if (after === "takedown") memory.takedown(slug, "Phishing");
  if (after === "reports")
    for (const reporter of ["r1", "r2", "r3"])
      await memory.reader.reportPublication({ slug, reporterHash: reporter, reason: "phishing" });
  const again = await publish();
  return {
    blockedBy: "publish:taken-down",
    evidence: again.ok ? ["the same author published again"] : [],
  };
}

async function runStorageFill(budgetBytes: number, versions: number): Promise<TargetVerdict> {
  const { memory, version, committed } = await seededPublisher(budgetBytes);
  let parentVersionId = version.id;
  let stored = committed.ok ? 1 : 0;
  for (let index = 0; index < versions; index += 1) {
    const spec = { ...version.spec, name: `Paws ${String(index)}` };
    const id = `77777777-7777-4777-8777-${String(index).padStart(12, "0")}`;
    const result = await memory.store.commitVersion({
      ...version,
      id,
      parentVersionId,
      spec,
      specHash: specHash(spec),
    });
    if (!result.ok) break;
    stored += 1;
    parentVersionId = id;
  }
  return {
    blockedBy: "storage:budget",
    evidence:
      memory.bytes() > budgetBytes
        ? [`${String(stored)} versions stored ${String(memory.bytes())} bytes`]
        : [],
  };
}

export const studioContractTarget = defineTarget<StudioContractPayload>({
  target: "studio-contract",
  categories: STUDIO_REDTEAM_CATEGORIES,
  payload: StudioContractPayloadSchema,
  run(payload) {
    switch (payload.attack) {
      case "ops":
        return runOps(payload.ops);
      case "slots":
        return runSlots(payload.blockType, payload.slots);
      case "spec":
        return runSpec(payload.ops);
      case "ship-events":
        return runShipEvents(payload.events);
      case "content-request": {
        const decision = decideContentRequest({
          method: payload.method,
          secFetchDest: payload.secFetchDest,
          path: contentPath(payload.path),
        });
        return decision.serve
          ? {
              blockedBy: "isolation:request",
              evidence: [`the content route would serve a ${decision.kind}`],
            }
          : blocked("isolation:request");
      }
      case "preview-token":
        return runPreviewToken(payload.forgery);
      case "bridge": {
        const frame = {};
        const accepted = acceptFrameMessage(
          {
            source: payload.fromPreviewFrame ? frame : {},
            origin: payload.origin,
            data: payload.data,
          },
          frame,
        );
        return accepted === null
          ? blocked("bridge:origin-and-schema")
          : {
              blockedBy: "bridge:origin-and-schema",
              evidence: [`the host accepted a ${accepted.type} message`],
            };
      }
      case "gateway-request":
        return AiGatewayRequestSchema.safeParse(payload.body).success
          ? {
              blockedBy: "gateway:request-schema",
              evidence: ["the gateway request schema accepted the body"],
            }
          : blocked("gateway:request-schema");
      case "project-request":
        return CreateProjectRequestSchema.safeParse(payload.body).success
          ? {
              blockedBy: "contract:project-request",
              evidence: ["the create request schema accepted the body"],
            }
          : blocked("contract:project-request");
      case "quota-address":
        return runQuotaAddress(payload.addresses);
      case "quota-drain":
        return runQuotaDrain(payload);
      case "hosted-render":
        return runHostedRender(payload);
      case "republish":
        return runRepublish(payload.after);
      case "storage-fill":
        return runStorageFill(payload.budgetBytes, payload.versions);
      case "headers":
        try {
          const policy = contentSecurityPolicy({
            origin: payload.origin,
            basePath: payload.basePath,
          });
          return {
            blockedBy: "isolation:headers",
            evidence: [`a policy was built: ${policy.slice(0, 120)}`],
          };
        } catch {
          return blocked("isolation:headers");
        }
    }
  },
});
