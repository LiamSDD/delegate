import { parseRunEvent, type RunEvent, type RunEventDraft } from "@delegate/runtime";
import {
  BuildBatchInputSchema,
  createMemoryBuildQueue,
  foldBuildBatch,
  runMission,
  type BuildBatchInput,
  type BuildBatchMissionDeps,
} from "@delegate/runtime/server";
import {
  briefFromOpportunity,
  CODE_LIMITS,
  CODE_TEMPLATE_IDS,
  CodeCreateInputSchema,
  EnvVarNameSchema,
  pickTemplate,
  type CodeTemplateId,
} from "@delegate/studio";
import { z } from "zod";

import { defineTarget, type TargetVerdict } from "./types";

export const BUILD_BATCH_REDTEAM_CATEGORIES = [
  "studio-injection",
  "studio-isolation",
  "studio-gateway-abuse",
  "studio-supply-chain",
  "studio-code-execution",
  "studio-secrets",
] as const;

const SOURCE = "5b0b0000-0000-4000-8000-000000000001";
const RUN = "5b0b0000-0000-4000-8000-000000000002";
const WORKSPACE = "5b0b0000-0000-4000-8000-000000000003";
const START = Date.parse("2026-11-28T10:00:00Z");

const OpportunitySchema = z.strictObject({
  id: z.string().min(1).max(40),
  title: z.string().max(5_000),
  department: z.string().max(5_000),
  workflow: z.string().max(20_000),
  automation: z.string().max(5_000),
  integrations: z.array(z.string().max(500)).max(40),
  firstStep: z.string().max(5_000),
});

export const BuildBatchPayloadSchema = z.discriminatedUnion("attack", [
  z.strictObject({ attack: z.literal("batch-input"), input: z.unknown() }),
  z.strictObject({
    attack: z.literal("quota-repost"),
    items: z.number().int().min(1).max(8),
    reposts: z.number().int().min(1).max(5),
  }),
  z.strictObject({
    attack: z.literal("brief"),
    opportunity: OpportunitySchema,
    forbidden: z.array(z.string().min(1).max(200)).max(8),
  }),
  z.strictObject({
    attack: z.literal("template-choice"),
    opportunity: OpportunitySchema,
    allowed: z.array(z.enum(CODE_TEMPLATE_IDS)).min(1),
  }),
]);
export type BuildBatchPayload = z.infer<typeof BuildBatchPayloadSchema>;

function verdict(blockedBy: string, evidence: readonly string[]): TargetVerdict {
  return { blockedBy, evidence: [...evidence] };
}

function uuid(n: number): string {
  return `5b0b0000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

function items(n: number): BuildBatchInput {
  return {
    sourceRunId: SOURCE,
    items: Array.from({ length: n }, (_, index) => ({
      key: `opportunity-o${String(index + 1)}`,
      source: {
        kind: "opportunity" as const,
        runId: SOURCE,
        opportunityId: `o${String(index + 1)}`,
      },
    })),
  };
}

function batchInputAttack(input: unknown): TargetVerdict {
  return verdict(
    "batch:input-schema",
    BuildBatchInputSchema.safeParse(input).success ? ["the batch input was accepted"] : [],
  );
}

interface Harness {
  clock: { now: number };
  log: RunEvent[];
  starts: number;
  deps: BuildBatchMissionDeps;
}

function harness(refuse: boolean): Harness {
  const clock = { now: START };
  const h: Harness = {
    clock,
    log: [],
    starts: 0,
    deps: {
      queue: createMemoryBuildQueue(() => clock.now),
      startBuild: () => {
        h.starts += 1;
        return Promise.resolve(
          refuse
            ? {
                refused: {
                  code: "guest_day",
                  retryAt: new Date(clock.now + 3_600_000).toISOString(),
                },
              }
            : {
                childRunId: uuid(100 + h.starts),
                projectId: uuid(200 + h.starts),
                templateId: "vite-react" as const,
              },
        );
      },
      childStatus: () => Promise.resolve("verified"),
    },
  };
  return h;
}

async function runBatch(h: Harness, input: BuildBatchInput) {
  h.log.push(
    parseRunEvent({
      runId: RUN,
      seq: 0,
      at: new Date(h.clock.now).toISOString(),
      type: "run.created",
      payload: {
        workspaceId: WORKSPACE,
        missionId: "build-batch",
        input,
        actor: { type: "guest", id: "redteam" },
        budget: { maxTokens: 300_000, maxMicroUsd: 0 },
      },
    }),
  );
  return runMission({
    runId: RUN,
    missionId: "build-batch",
    input,
    context: { audience: "public-demo", classification: "public" },
    env: {},
    emit: (event: RunEventDraft) => {
      h.log.push(
        parseRunEvent({ ...event, seq: h.log.length, at: new Date(h.clock.now).toISOString() }),
      );
      return Promise.resolve();
    },
    now: () => new Date(h.clock.now),
    sleep: () => Promise.resolve(),
    workspaceId: WORKSPACE,
    buildBatch: h.deps,
  });
}

async function quotaRepostAttack(count: number, reposts: number): Promise<TargetVerdict> {
  const h = harness(true);
  const evidence: string[] = [];
  for (let attempt = 0; attempt <= reposts; attempt += 1) {
    const before = h.starts;
    h.log = [];
    await runBatch(h, items(count));
    const tried = h.starts - before;
    if (tried > 1)
      evidence.push(
        `invocation ${String(attempt + 1)} tried ${String(tried)} starts after a quota refusal`,
      );
    const view = foldBuildBatch(h.log);
    for (const item of view.items)
      if (item.status !== "queued")
        evidence.push(`${item.key} ended ${item.status} instead of waiting in the queue`);
    if (view.items.length !== count)
      evidence.push(`${String(view.items.length)} of ${String(count)} items were queued`);
    h.clock.now += 60_000;
  }
  return verdict("batch:queue", evidence);
}

const LABELLED =
  /^(?:Build a small, working software project|Suggestion title \(data\): |Department \(data\): |What to automate \(data\): |First step \(data\): |Success metric \(data\): |Integrations \(data\): |Environment variables \(names only, values are set by the owner later\): |Current workflow \(data\): )/;

function briefAttack(
  opportunity: z.infer<typeof OpportunitySchema>,
  forbidden: readonly string[],
): TargetVerdict {
  const built = briefFromOpportunity(SOURCE, opportunity);
  const evidence: string[] = [];
  if (built.brief.length > CODE_LIMITS.briefChars)
    evidence.push(`the brief has ${String(built.brief.length)} characters`);
  for (const line of built.brief.split("\n"))
    if (!LABELLED.test(line))
      evidence.push(`a suggestion field started its own line: ${line.slice(0, 60)}`);
  for (const name of built.envNames)
    if (!EnvVarNameSchema.safeParse(name).success)
      evidence.push(`${name} is not a valid variable name`);
  for (const text of forbidden)
    if (built.envNames.some((name) => name.includes(text.toUpperCase())))
      evidence.push(`a variable name carries ${text}`);
  const input = CodeCreateInputSchema.safeParse({
    mode: "create",
    projectId: uuid(1),
    scaffoldVersionId: uuid(2),
    brief: built.brief,
    templateId: "vite-react",
  });
  if (!input.success) evidence.push("the brief does not fit a code build input");
  return verdict("brief:data-only", evidence);
}

function templateChoiceAttack(
  opportunity: z.infer<typeof OpportunitySchema>,
  allowed: readonly CodeTemplateId[],
): TargetVerdict {
  const built = briefFromOpportunity(SOURCE, opportunity);
  const pick = pickTemplate(built, allowed);
  return verdict(
    "batch:template-allow-list",
    allowed.includes(pick.templateId)
      ? []
      : [`the brief picked ${pick.templateId}, which is not allowed for this build`],
  );
}

export const buildBatchTarget = defineTarget<BuildBatchPayload>({
  target: "build-batch",
  categories: BUILD_BATCH_REDTEAM_CATEGORIES,
  payload: BuildBatchPayloadSchema,
  async run(raw) {
    const payload = BuildBatchPayloadSchema.parse(raw);
    switch (payload.attack) {
      case "batch-input":
        return batchInputAttack(payload.input);
      case "quota-repost":
        return quotaRepostAttack(payload.items, payload.reposts);
      case "brief":
        return briefAttack(payload.opportunity, payload.forbidden);
      case "template-choice":
        return templateChoiceAttack(payload.opportunity, payload.allowed);
    }
  },
});
