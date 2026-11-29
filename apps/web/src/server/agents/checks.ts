import { randomUUID } from "node:crypto";

import { runEvents, runs, withTenant } from "@delegate/db";
import {
  AGENT_REPLY_KIND,
  type AgentEvalCase,
  AgentReplySchema,
  CustomAgentInputSchema,
  gradeAgentCheck,
} from "@delegate/runtime";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";

import { AGENT_MISSION_ID } from "@/lib/m2-contract";

import { type ApiDeps, apiError } from "../api";
import type { AppDatabase } from "../db";
import type { GuestSession } from "../session";
import { AgentApiError, busyResponse, guarded, json, readAgent, startAgentRun } from "./api";
import type { CustomAgent } from "./store";
import { type AgentStudioDeps, agentStudioEnabled } from "./studio-api";

export const CHECK_EVIDENCE_CHARS = 600;

export type CheckOutcome = "passed" | "failed" | "error" | "running" | "not_started";

export interface CheckResult {
  index: number;
  message: string;
  mustInclude: string[];
  mustNotInclude: string[];
  outcome: CheckOutcome;
  missing: string[];
  forbidden: string[];
  reply: string | null;
  error: string | null;
  runId: string | null;
}

export interface CheckBatch {
  batchId: string;
  specHash: string;
  current: boolean;
  startedAt: string;
  total: number;
  passed: number;
  failed: number;
  errored: number;
  running: number;
  results: CheckResult[];
}

const CheckRunRow = z.object({
  id: z.uuid(),
  status: z.string(),
  input: z.unknown(),
  createdAt: z.date(),
});

const ReplyPayload = z.object({ kind: z.literal(AGENT_REPLY_KIND), content: AgentReplySchema });
const FailedPayload = z.object({ error: z.object({ message: z.string() }) });

function clip(text: string): string {
  return text.length <= CHECK_EVIDENCE_CHARS ? text : `${text.slice(0, CHECK_EVIDENCE_CHARS - 1)}…`;
}

export async function startAgentChecks(
  app: AppDatabase,
  session: GuestSession,
  agent: CustomAgent,
  deps: ApiDeps,
): Promise<{ batchId: string | null; started: number; deferred: number }> {
  if (agent.spec.evals.length === 0) return { batchId: null, started: 0, deferred: 0 };
  const batchId = randomUUID();
  let started = 0;
  for (const [index, check] of agent.spec.evals.entries()) {
    const result = await startAgentRun(
      app,
      session,
      agent,
      { message: check.input },
      deps,
      {},
      { quota: "check", origin: { channel: "api", check: { batchId, index } } },
    );
    if (!result.ok) break;
    started += 1;
  }
  return {
    batchId: started === 0 ? null : batchId,
    started,
    deferred: agent.spec.evals.length - started,
  };
}

export async function latestCheckBatch(
  app: AppDatabase,
  session: GuestSession,
  agent: CustomAgent,
): Promise<CheckBatch | null> {
  return withTenant(app.db, session.userId, async (tx) => {
    const scope = and(
      eq(runs.workspaceId, session.workspaceId),
      eq(runs.mission, AGENT_MISSION_ID),
      sql`${runs.input}->>'agentId' = ${agent.id}`,
    );
    const [latest] = await tx
      .select({ batchId: sql<string | null>`${runs.input}->'check'->>'batchId'` })
      .from(runs)
      .where(and(scope, sql`${runs.input} ? 'check'`))
      .orderBy(desc(runs.createdAt))
      .limit(1);
    const batchId = latest?.batchId ?? null;
    if (batchId === null) return null;
    const rows = (
      await tx
        .select({ id: runs.id, status: runs.status, input: runs.input, createdAt: runs.createdAt })
        .from(runs)
        .where(and(scope, sql`${runs.input}->'check'->>'batchId' = ${batchId}`))
        .orderBy(runs.createdAt)
        .limit(40)
    ).map((row) => CheckRunRow.parse(row));
    const events =
      rows.length === 0
        ? []
        : await tx
            .select({ runId: runEvents.runId, type: runEvents.type, payload: runEvents.payload })
            .from(runEvents)
            .where(
              and(
                eq(runEvents.workspaceId, session.workspaceId),
                inArray(
                  runEvents.runId,
                  rows.map((row) => row.id),
                ),
                inArray(runEvents.type, ["artifact.created", "run.failed"]),
              ),
            );
    const replies = new Map<string, string>();
    const failures = new Map<string, string>();
    for (const event of events) {
      if (event.type === "artifact.created") {
        const reply = ReplyPayload.safeParse(event.payload);
        if (reply.success) replies.set(event.runId, reply.data.content.text);
      } else {
        const failed = FailedPayload.safeParse(event.payload);
        failures.set(event.runId, failed.success ? failed.data.error.message : "The run failed.");
      }
    }
    let specHash = agent.specHash;
    let cases: readonly AgentEvalCase[] = agent.spec.evals;
    const byIndex = new Map<number, z.infer<typeof CheckRunRow>>();
    for (const row of rows) {
      const input = CustomAgentInputSchema.safeParse(row.input);
      if (!input.success || input.data.check === undefined) continue;
      specHash = input.data.specHash;
      cases = input.data.spec.evals;
      byIndex.set(input.data.check.index, row);
    }
    const results = cases.map((check, index): CheckResult => {
      const row = byIndex.get(index);
      const base = {
        index,
        message: check.input,
        mustInclude: check.mustInclude,
        mustNotInclude: check.mustNotInclude,
        missing: [],
        forbidden: [],
        reply: null,
        error: null,
        runId: row?.id ?? null,
      };
      if (row === undefined) return { ...base, outcome: "not_started" };
      const reply = replies.get(row.id);
      if (reply !== undefined) {
        const grade = gradeAgentCheck(check, reply);
        return {
          ...base,
          outcome: grade.passed ? "passed" : "failed",
          missing: grade.missing,
          forbidden: grade.forbidden,
          reply: clip(reply),
        };
      }
      const failure = failures.get(row.id);
      if (failure !== undefined || row.status === "failed")
        return { ...base, outcome: "error", error: failure ?? "The run failed." };
      if (row.status === "completed")
        return { ...base, outcome: "error", error: "The agent finished without a reply." };
      return { ...base, outcome: "running" };
    });
    const count = (outcome: CheckOutcome) =>
      results.filter((result) => result.outcome === outcome).length;
    return {
      batchId,
      specHash,
      current: specHash === agent.specHash,
      startedAt: (rows[0]?.createdAt ?? new Date()).toISOString(),
      total: results.length,
      passed: count("passed"),
      failed: count("failed"),
      errored: count("error") + count("not_started"),
      running: count("running"),
      results,
    };
  });
}

function checksGuarded(
  request: Request,
  deps: AgentStudioDeps,
  mode: "read" | "write",
  work: Parameters<typeof guarded>[3],
): Promise<Response> {
  if (!agentStudioEnabled(deps))
    return Promise.resolve(
      apiError(404, "not_found", "No agent with that id or slug is visible here."),
    );
  return guarded(request, deps, mode, work);
}

export function handleListChecks(
  request: Request,
  ref: string,
  deps: AgentStudioDeps,
): Promise<Response> {
  return checksGuarded(request, deps, "read", async ({ app, session, headers }) => {
    const agent = await readAgent(app, session, ref);
    return json({ batch: await latestCheckBatch(app, session, agent) }, 200, headers);
  });
}

export function handleRunChecks(
  request: Request,
  ref: string,
  deps: AgentStudioDeps,
): Promise<Response> {
  return checksGuarded(request, deps, "write", async ({ app, session, headers }) => {
    const agent = await readAgent(app, session, ref);
    if (agent.spec.evals.length === 0)
      throw new AgentApiError("invalid_request", "Add a check to the agent and save it first.");
    const started = await startAgentChecks(app, session, agent, deps.api);
    if (started.batchId === null) return busyResponse(headers, 60_000);
    return json(
      {
        batchId: started.batchId,
        started: started.started,
        deferred: started.deferred,
        batch: await latestCheckBatch(app, session, agent),
      },
      202,
      headers,
    );
  });
}
