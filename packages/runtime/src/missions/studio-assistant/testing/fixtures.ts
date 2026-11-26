import {
  applyOps,
  STUDIO_QUOTAS,
  type AiFeature,
  type ProjectSpec,
  type QuotaStore,
  type SpecOp,
} from "@delegate/studio";
import { createPreviewTokens, newAiKey, sha256Hex, specHash } from "@delegate/studio/node";
import { createMemoryStudio, FAKE_KIT_VERSION, sampleSpec } from "@delegate/studio/testing";

import { createStudioAiGateway, type StudioAiGatewayDeps } from "../gateway";

export const DOG_WALKING_FAQ = [
  {
    question: "When do you walk dogs?",
    answer: "We walk dogs from 7am to 7pm on weekdays, and from 9am to 1pm on Saturdays.",
  },
  {
    question: "Which areas do you cover?",
    answer: "Headingley, Hyde Park and Meanwood in Leeds.",
  },
  {
    question: "How many dogs are in a group?",
    answer: "At most four dogs walk together, so every dog gets attention.",
  },
];

export const SAMPLE_FEATURES: AiFeature[] = [
  {
    id: "summary",
    label: "Summarise a review",
    inputMaxChars: 1_000,
    kind: "summarise",
    length: "short",
  },
  {
    id: "triage",
    label: "Sort a request",
    inputMaxChars: 500,
    kind: "classify",
    labels: ["Booking", "Question", "Complaint"],
  },
  {
    id: "reply",
    label: "Draft a reply",
    inputMaxChars: 1_000,
    kind: "draft",
    purpose: "reply",
    tone: "warm",
  },
  {
    id: "details",
    label: "Read booking details",
    inputMaxChars: 800,
    kind: "extract",
    fields: ["dogName", "date", "phone"],
  },
];

export function assistantSpec(
  projectId?: string,
  extra: readonly SpecOp[] = [],
  faq: readonly { question: string; answer: string }[] = DOG_WALKING_FAQ,
): ProjectSpec {
  const ops: SpecOp[] = [
    {
      op: "add_block",
      pageId: "home",
      block: {
        id: "faq",
        type: "faq",
        variant: "list",
        source: "model",
        slots: { heading: "Questions", items: faq.map((item) => ({ ...item })) },
      },
    },
    { op: "set_assistant", assistant: { enabled: true } },
    ...SAMPLE_FEATURES.map((feature): SpecOp => ({ op: "set_ai_feature", feature })),
    ...extra,
  ];
  const built = applyOps(sampleSpec(projectId), ops);
  if (!built.ok) throw new Error(built.issues[0]?.message ?? "invalid assistant spec");
  return built.spec;
}

export const GATEWAY_APP_ORIGIN = "https://delegate.example";
export const GATEWAY_SITE_ORIGIN = "https://dogs.example";
export const GATEWAY_PREVIEW_SECRET = "p".repeat(32);

export interface GatewayFixtureOptions {
  guest?: boolean;
  now?: () => Date;
  run?: StudioAiGatewayDeps["run"];
  quotas?: QuotaStore;
}

export function gatewayFixture(options: GatewayFixtureOptions = {}) {
  let clock = Date.parse("2026-11-26T09:00:00.000Z");
  const now = options.now ?? (() => new Date(clock));
  const memory = createMemoryStudio({ guest: options.guest ?? false, now, githubLogin: "octocat" });
  const tokens = createPreviewTokens(GATEWAY_PREVIEW_SECRET);
  const workspaceId = "00000000-0000-4000-8000-000000000001";
  const userId = "00000000-0000-4000-8000-0000000000aa";
  const projects: { projectId: string; versionId: string; token: string; slug: string }[] = [];

  async function addProject(projectId: string, spec: ProjectSpec) {
    await memory.store.createProject({ id: projectId, name: spec.name, archetype: spec.archetype });
    const runId = `${projectId.slice(0, 24)}${String(900_000_000_000 + projects.length)}`;
    memory.registerRun(runId);
    const versionId = `${projectId.slice(0, 24)}${String(800_000_000_000 + projects.length)}`;
    const committed = await memory.store.commitVersion({
      id: versionId,
      projectId,
      parentVersionId: null,
      runId,
      label: "First version",
      spec,
      specHash: specHash(spec),
      outputHash: sha256Hex(`output ${projectId}`),
      kitVersion: FAKE_KIT_VERSION,
      mode: "model",
      status: "checked",
      checks: null,
    });
    if (!committed.ok) throw new Error(committed.refusal);
    const slug = `slug${projectId.replace(/-/g, "").slice(0, 18)}`;
    const published = await memory.store.publish({
      projectId,
      versionId,
      runId,
      specHash: specHash(spec),
      outputHash: sha256Hex(`output ${projectId}`),
      kitVersion: FAKE_KIT_VERSION,
      slug,
      expiresAt: new Date(now().getTime() + 86_400_000),
    });
    if (!published.ok) throw new Error(published.refusal);
    const token = tokens.sign({
      v: 1,
      projectId,
      versionId,
      workspaceId,
      userId,
      expiresAt: Math.floor(now().getTime() / 1_000) + 900,
    });
    projects.push({ projectId, versionId, token, slug });
    return { projectId, versionId, token, slug };
  }

  async function addKey(projectId: string, origins: string[], expiresAt: Date | null = null) {
    const key = newAiKey();
    const created = await memory.store.createAiKey({
      projectId,
      prefix: key.prefix,
      keyHash: key.keyHash,
      origins,
      expiresAt,
    });
    if (!created.ok) throw new Error(created.refusal);
    return { key: key.key, record: created.value };
  }

  const runs: { featureId: string; input: string }[] = [];
  const run: StudioAiGatewayDeps["run"] =
    options.run ??
    ((request) => {
      runs.push({ featureId: request.feature?.id ?? "assistant", input: request.input });
      return Promise.resolve({
        ok: true,
        output:
          request.feature === null
            ? {
                kind: "answer",
                text: "We walk dogs from 7am to 7pm on weekdays [1].",
                refused: false,
                citations: [
                  {
                    pageId: "home",
                    blockId: "faq",
                    title: "Home · Questions",
                    quote:
                      "We walk dogs from 7am to 7pm on weekdays, and from 9am to 1pm on Saturdays.",
                  },
                ],
              }
            : { kind: "summarise", text: "A short summary." },
        servedBy: { provider: "fake", model: "fake-fast" },
      });
    });

  const quotas = options.quotas ?? memory.quotas;
  const gateway = createStudioAiGateway({
    appOrigin: GATEWAY_APP_ORIGIN,
    quotas,
    reader: memory.reader,
    now,
    run,
    async resolvePreview(token, at) {
      const claims = tokens.verify(token, at);
      if (claims === null) return null;
      const version = await memory.store.getVersion(claims.projectId, claims.versionId);
      return version === null
        ? null
        : {
            projectId: claims.projectId,
            workspaceId: claims.workspaceId,
            guest: options.guest ?? false,
            spec: version.spec,
          };
    },
  });

  const globalUsed = async (scope: "ai.global.minute" | "ai.global.day") =>
    (
      await quotas.take({
        scope,
        subject: "gateway",
        limit: 1,
        windowSeconds: STUDIO_QUOTAS[scope].windowSeconds,
        cost: 2,
      })
    ).used;

  return {
    memory,
    gateway,
    runs,
    addProject,
    addKey,
    globalUsed,
    advance(ms: number) {
      clock += ms;
    },
  };
}

export function gatewayRequest(
  body: unknown,
  headers: Record<string, string | null> = {},
): Request {
  const merged: Record<string, string> = {};
  const defaults: Record<string, string> = {
    "content-type": "application/json",
    origin: GATEWAY_APP_ORIGIN,
    "sec-fetch-site": "same-origin",
  };
  for (const [name, value] of Object.entries({ ...defaults, ...headers }))
    if (value !== null) merged[name] = value;
  return new Request(`${GATEWAY_APP_ORIGIN}/api/studio/ai/v1`, {
    method: "POST",
    headers: merged,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}
