import {
  ContentFactSchema,
  STUDIO_LIMITS,
  StudioCreateInputSchema,
  type ContentFact,
  type ContentPack,
} from "@delegate/studio";
import { z } from "zod";

import { type ChildHandoff } from "../../events";
import { AUTOMATION_AUDIT_KIND, AutomationAuditSchema } from "../automation-audit/schema";
import { CompanyXrayBriefSchema } from "../company-xray/brief";
import { GOAL_BRIEF_KIND, GoalBriefSchema, type GoalBrief } from "../custom-goal/schema";
import { NEXT_ACTIONS_KIND, NextActionsSchema } from "../next-actions";

export const STUDIO_CONTRACT = "goal-brief → studio" as const;

export const STUDIO_NODE = {
  nodeId: "studio",
  missionId: "studio",
  label: "Studio build",
} as const;

export const STUDIO_FACT_SOURCES = [
  { kind: GOAL_BRIEF_KIND, schema: GoalBriefSchema },
  { kind: "company-xray-brief", schema: CompanyXrayBriefSchema },
  { kind: AUTOMATION_AUDIT_KIND, schema: AutomationAuditSchema },
] as const;

export interface FactArtifact {
  artifactId: string;
  kind: string;
  content: unknown;
}

const SKIPPED_KEYS: ReadonlySet<string> = new Set([
  "sources",
  "risks",
  "openQuestions",
  "assumptions",
  "verification",
  "partial",
  "shortfall",
  "promptVersions",
]);

const CitedClaimSchema = z.object({
  text: z.string().trim().min(1),
  citations: z.array(z.string().min(1)).min(1),
  support: z.string().optional(),
});

const SourceSchema = z.object({ sourceId: z.string(), url: z.url(), title: z.string() });

interface CitedClaim {
  text: string;
  sourceUrl: string;
  sourceTitle: string;
}

function collectClaims(value: unknown, sources: ReadonlyMap<string, z.infer<typeof SourceSchema>>) {
  const found: CitedClaim[] = [];
  const visit = (node: unknown) => {
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    if (node === null || typeof node !== "object") return;
    const claim = CitedClaimSchema.safeParse(node);
    if (claim.success) {
      const source = claim.data.citations
        .map((citation) => sources.get(citation))
        .find((entry) => entry !== undefined);
      if (source !== undefined && claim.data.support !== "unverified")
        found.push({ text: claim.data.text, sourceUrl: source.url, sourceTitle: source.title });
      return;
    }
    for (const [key, inner] of Object.entries(node)) if (!SKIPPED_KEYS.has(key)) visit(inner);
  };
  visit(value);
  return found;
}

const FACT_MAX_CHARS = 300;

function factText(text: string): string | null {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= FACT_MAX_CHARS) return flat;
  const sentence = /^.+?[.!?](?=\s|$)/.exec(flat)?.[0];
  return sentence !== undefined && sentence.length <= FACT_MAX_CHARS ? sentence : null;
}

export function contentFactsFromArtifacts(artifacts: readonly FactArtifact[]): ContentFact[] {
  const facts: ContentFact[] = [];
  const seen = new Set<string>();
  for (const { kind, schema } of STUDIO_FACT_SOURCES) {
    const artifact = artifacts.find((entry) => entry.kind === kind);
    if (artifact === undefined) continue;
    const parsed = schema.safeParse(artifact.content);
    if (!parsed.success) continue;
    const sources = new Map(
      z
        .array(SourceSchema)
        .catch([])
        .parse((parsed.data as { sources?: unknown }).sources ?? [])
        .map((source) => [source.sourceId, source]),
    );
    for (const claim of collectClaims(parsed.data, sources)) {
      if (facts.length >= STUDIO_LIMITS.contentFacts) return facts;
      const text = factText(claim.text);
      if (text === null || seen.has(text.toLowerCase())) continue;
      const title = claim.sourceTitle.replace(/\s+/g, " ").trim().slice(0, 160);
      const fact = ContentFactSchema.safeParse({
        id: `f${String(facts.length + 1)}`,
        text,
        sourceUrl: claim.sourceUrl,
        ...(title === "" ? {} : { sourceTitle: title }),
      });
      if (!fact.success) continue;
      seen.add(text.toLowerCase());
      facts.push(fact.data);
    }
  }
  return facts;
}

export function contentPackFromArtifacts(
  fromRunId: string,
  artifacts: readonly FactArtifact[],
): ContentPack | null {
  const facts = contentFactsFromArtifacts(artifacts);
  return facts.length === 0 ? null : { fromRunId, facts };
}

const BUILD_VERB =
  /\b(?:make|build|create|design|launch|set ?up|put together|spin up|need|want|start)\b/i;
const PRODUCT_NOUN =
  /\b(?:landing ?page|home ?page|web ?site|web ?app|one-pager|microsite|portfolio|docs? site|documentation site|dashboard|tracker|directory|intake form|booking (?:page|form)|(?:a|an|my|our|the)\s+(?:simple\s+|small\s+|new\s+|little\s+)?(?:site|app))\b/i;

export function goalAsksForProduct(goal: string): boolean {
  return BUILD_VERB.test(goal) && PRODUCT_NOUN.test(goal);
}

export type StudioHandoff =
  | { ok: true; input: Record<string, unknown>; from: ChildHandoff; action: string | null }
  | { ok: false; message: string };

export interface ChoiceArtifact {
  artifactId: string;
  kind: string;
  content: unknown;
}

function studioBrief(brief: GoalBrief): string {
  const top = brief.actions[0]?.title;
  const text = top === undefined ? brief.goal : `${brief.goal}\n\nStart with: ${top}`;
  return text.slice(0, STUDIO_LIMITS.briefChars);
}

export function studioInputFromBrief(
  briefRunId: string,
  artifacts: ReadonlyMap<string, ChoiceArtifact>,
  newId: () => string = () => globalThis.crypto.randomUUID(),
): StudioHandoff {
  const artifact = artifacts.get(GOAL_BRIEF_KIND);
  const brief = GoalBriefSchema.safeParse(artifact?.content);
  if (artifact === undefined || !brief.success)
    return { ok: false, message: `${STUDIO_CONTRACT}: the goal brief is not complete` };
  const content = contentPackFromArtifacts(briefRunId, [...artifacts.values()]);
  const parsed = StudioCreateInputSchema.safeParse({
    mode: "create",
    projectId: newId(),
    scaffoldVersionId: newId(),
    brief: studioBrief(brief.data),
    ...(content === null ? {} : { content }),
  });
  if (!parsed.success)
    return {
      ok: false,
      message: `${STUDIO_CONTRACT}: ${parsed.error.issues
        .slice(0, 3)
        .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
        .join("; ")}`.slice(0, 400),
    };
  const top = brief.data.actions[0]?.title ?? null;
  return {
    ok: true,
    input: parsed.data,
    action: top,
    from: {
      contract: STUDIO_CONTRACT,
      fromRunId: briefRunId,
      artifactId: artifact.artifactId,
      itemTitle: (top ?? brief.data.objective).slice(0, 160),
    },
  };
}

export function wantsStudio(artifacts: ReadonlyMap<string, ChoiceArtifact>): boolean {
  const brief = GoalBriefSchema.safeParse(artifacts.get(GOAL_BRIEF_KIND)?.content);
  if (brief.success && goalAsksForProduct(brief.data.goal)) return true;
  const listed = NextActionsSchema.safeParse(artifacts.get(NEXT_ACTIONS_KIND)?.content);
  const first = listed.success
    ? listed.data.actions.find((action) => action.available && launchable(action.missionId))
    : undefined;
  return first?.missionId === STUDIO_NODE.missionId;
}

const LAUNCHABLE: ReadonlySet<string> = new Set([
  "company-xray",
  "automation-audit",
  "build-agent",
  "repo-xray",
  "ship-a-pr",
  STUDIO_NODE.missionId,
]);

function launchable(missionId: string): boolean {
  return LAUNCHABLE.has(missionId);
}
