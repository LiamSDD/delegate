import { applyOps, type ProjectSpec, type QuotaStore, type SpecOp } from "@delegate/studio";
import { createPreviewTokens, newAiKey, sha256Hex, specHash } from "@delegate/studio/node";
import { createMemoryStudio, FAKE_KIT_VERSION, sampleSpec } from "@delegate/studio/testing";

import { STUDIO_TEST_SECRET } from "../../testing";
import type { AiGatewayParts } from "../gateway";
import type { AiKeyParts } from "../keys";

export const AI_PROJECT = "11111111-1111-4111-8111-111111111111";
export const AI_SITE_ORIGIN = "https://dogs.example";
export const AI_APP_ORIGIN = "https://delegate.example";

export function aiTestSpec(projectId: string = AI_PROJECT): ProjectSpec {
  const ops: SpecOp[] = [
    {
      op: "add_block",
      pageId: "home",
      block: {
        id: "faq",
        type: "faq",
        variant: "list",
        source: "model",
        slots: {
          heading: "Questions",
          items: [
            {
              question: "When do you walk dogs?",
              answer: "We walk dogs from 7am to 7pm on weekdays, and from 9am to 1pm on Saturdays.",
            },
            {
              question: "Which areas do you cover?",
              answer: "Headingley, Hyde Park and Meanwood.",
            },
          ],
        },
      },
    },
    { op: "set_assistant", assistant: { enabled: true } },
    {
      op: "set_ai_feature",
      feature: {
        id: "summary",
        label: "Summarise a review",
        inputMaxChars: 1_000,
        kind: "summarise",
        length: "short",
      },
    },
  ];
  const built = applyOps(sampleSpec(projectId), ops);
  if (!built.ok) throw new Error(built.issues[0]?.message ?? "invalid spec");
  return built.spec;
}

export async function aiTestProject(
  options: { guest?: boolean; now?: () => Date; quotas?: QuotaStore } = {},
) {
  const now = options.now ?? (() => new Date());
  const memory = createMemoryStudio({ guest: options.guest ?? false, now, githubLogin: "octocat" });
  const spec = aiTestSpec();
  await memory.store.createProject({ id: AI_PROJECT, name: spec.name, archetype: spec.archetype });
  const runId = "22222222-2222-4222-8222-000000000001";
  const versionId = "22222222-2222-4222-8222-000000000002";
  memory.registerRun(runId);
  const committed = await memory.store.commitVersion({
    id: versionId,
    projectId: AI_PROJECT,
    parentVersionId: null,
    runId,
    label: "First version",
    spec,
    specHash: specHash(spec),
    outputHash: sha256Hex("output"),
    kitVersion: FAKE_KIT_VERSION,
    mode: "model",
    status: "checked",
    checks: null,
  });
  if (!committed.ok) throw new Error(committed.refusal);
  const token = createPreviewTokens(STUDIO_TEST_SECRET).sign({
    v: 1,
    projectId: AI_PROJECT,
    versionId,
    workspaceId: "00000000-0000-4000-8000-000000000001",
    userId: "00000000-0000-4000-8000-0000000000aa",
    expiresAt: Math.floor(now().getTime() / 1_000) + 900,
  });
  const minted = newAiKey();
  const created = await memory.store.createAiKey({
    projectId: AI_PROJECT,
    prefix: minted.prefix,
    keyHash: minted.keyHash,
    origins: [AI_SITE_ORIGIN],
    expiresAt: null,
  });
  if (!created.ok) throw new Error(created.refusal);
  const quotas = options.quotas ?? memory.quotas;
  const gatewayParts = (run: AiGatewayParts["run"]): AiGatewayParts => ({
    reader: () => memory.reader,
    quotas: () => quotas,
    store: () => memory.store,
    githubLogin: () => Promise.resolve(options.guest === true ? undefined : "octocat"),
    ...(run === undefined ? {} : { run }),
  });
  const keyParts: AiKeyParts = {
    store: () => memory.store,
    quotas: () => quotas,
    githubLogin: () => Promise.resolve(options.guest === true ? undefined : "octocat"),
  };
  return {
    memory,
    spec,
    token,
    key: minted.key,
    keyRecord: created.value,
    quotas,
    gatewayParts,
    keyParts,
  };
}
