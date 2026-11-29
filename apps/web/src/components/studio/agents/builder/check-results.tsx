"use client";

import { Play, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { z } from "zod";

import { noticeClass, toneClass } from "./fields";

const ResultSchema = z.object({
  index: z.number(),
  message: z.string(),
  mustInclude: z.array(z.string()),
  mustNotInclude: z.array(z.string()),
  outcome: z.enum(["passed", "failed", "error", "running", "not_started"]),
  missing: z.array(z.string()),
  forbidden: z.array(z.string()),
  reply: z.string().nullable(),
  error: z.string().nullable(),
  runId: z.uuid().nullable(),
});

const BatchSchema = z.object({
  batchId: z.uuid(),
  specHash: z.string(),
  current: z.boolean(),
  startedAt: z.string(),
  total: z.number(),
  passed: z.number(),
  failed: z.number(),
  errored: z.number(),
  running: z.number(),
  results: z.array(ResultSchema),
});
export type CheckBatchView = z.infer<typeof BatchSchema>;

const ErrorBody = z.object({ error: z.object({ message: z.string() }) });
const POLL_MS = 3_000;

async function request(
  fetchImpl: typeof fetch,
  agentId: string,
  method: "GET" | "POST",
): Promise<CheckBatchView | null> {
  const response = await fetchImpl(`/api/agents/${encodeURIComponent(agentId)}/checks`, {
    method,
    ...(method === "POST" ? { headers: { "content-type": "application/json" }, body: "{}" } : {}),
  });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const failure = ErrorBody.safeParse(body);
    throw new Error(failure.success ? failure.data.error.message : "The checks could not load.");
  }
  return z.object({ batch: BatchSchema.nullable() }).parse(body).batch;
}

const OUTCOME: Record<
  CheckBatchView["results"][number]["outcome"],
  { label: string; badge: string }
> = {
  passed: { label: "Passed", badge: "badge badge-success" },
  failed: { label: "Failed", badge: "badge badge-danger" },
  error: { label: "Did not run", badge: "badge badge-warning" },
  not_started: { label: "Not started", badge: "badge" },
  running: { label: "Running", badge: "badge badge-accent" },
};

function summary(batch: CheckBatchView): string {
  if (batch.running > 0)
    return `Running ${String(batch.running)} of ${String(batch.total)} checks on the saved version…`;
  const parts = [`${String(batch.passed)} of ${String(batch.total)} passed`];
  if (batch.failed > 0) parts.push(`${String(batch.failed)} failed`);
  if (batch.errored > 0) parts.push(`${String(batch.errored)} did not run`);
  return parts.join(", ");
}

export function CheckResults({
  agentId,
  checks,
  dirty,
  fetchImpl,
}: {
  agentId: string | null;
  checks: number;
  dirty: boolean;
  fetchImpl?: typeof fetch;
}) {
  const [batch, setBatch] = useState<CheckBatchView | null | undefined>(undefined);
  const [problem, setProblem] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const call = fetchImpl ?? ((input, init) => fetch(input, init));
  const load = useCallback(() => {
    if (agentId === null) return;
    request(fetchImpl ?? ((input, init) => fetch(input, init)), agentId, "GET")
      .then((next) => {
        setBatch(next);
        setProblem(null);
      })
      .catch((error: unknown) => {
        setProblem(error instanceof Error ? error.message : "The checks could not load.");
      });
  }, [agentId, fetchImpl]);
  useEffect(() => {
    load();
  }, [load, dirty]);
  const running = (batch?.running ?? 0) > 0;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(load, POLL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [running, load]);

  if (agentId === null || checks === 0) return null;
  const run = () => {
    setStarting(true);
    setProblem(null);
    request(call, agentId, "POST")
      .then((next) => {
        setBatch(next);
      })
      .catch((error: unknown) => {
        setProblem(error instanceof Error ? error.message : "The checks could not start.");
      })
      .finally(() => {
        setStarting(false);
      });
  };

  return (
    <section aria-label="Check results" className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 text-sm text-text-muted" aria-live="polite">
          {batch === undefined
            ? "Loading the last results…"
            : batch === null
              ? "These checks have not run yet. They run on every save and when you run them here."
              : summary(batch)}
        </p>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={starting || running || dirty}
          title={dirty ? "Save the agent first; checks run on the saved version." : undefined}
          onClick={run}
        >
          {starting || running ? (
            <RefreshCw aria-hidden="true" className="motion-safe:animate-spin" />
          ) : (
            <Play aria-hidden="true" />
          )}
          {starting ? "Starting…" : running ? "Running…" : "Run checks"}
        </button>
      </div>
      {dirty ? (
        <p className="text-xs text-text-subtle">
          You have unsaved changes. Checks run on the saved version, so save to check them.
        </p>
      ) : null}
      {problem === null ? null : (
        <p role="alert" className={`${noticeClass} ${toneClass.error}`}>
          {problem}
        </p>
      )}
      {batch === null || batch === undefined ? null : (
        <>
          {batch.current ? null : (
            <p className={`${noticeClass} ${toneClass.warn}`}>
              These results are for an earlier version of the agent. Run the checks again.
            </p>
          )}
          <ol className="flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border">
            {batch.results.map((result) => {
              const outcome = OUTCOME[result.outcome];
              return (
                <li key={result.index} className="flex min-w-0 flex-col gap-2 px-3.5 py-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <span className={`${outcome.badge} shrink-0`}>{outcome.label}</span>
                    <p className="min-w-0 flex-1 text-sm break-words text-text">{result.message}</p>
                    {result.runId === null ? null : (
                      <a href={`/runs/${result.runId}`} className="link shrink-0 text-xs">
                        Open the run
                      </a>
                    )}
                  </div>
                  {result.missing.length === 0 ? null : (
                    <p className="text-xs break-words text-danger">
                      Missing: {result.missing.map((phrase) => `“${phrase}”`).join(", ")}
                    </p>
                  )}
                  {result.forbidden.length === 0 ? null : (
                    <p className="text-xs break-words text-danger">
                      Should not say: {result.forbidden.map((phrase) => `“${phrase}”`).join(", ")}
                    </p>
                  )}
                  {result.error === null ? null : (
                    <p className="text-xs break-words text-text-muted">{result.error}</p>
                  )}
                  {result.reply === null ? null : (
                    <details className="group min-w-0">
                      <summary className="cursor-pointer text-xs text-text-subtle select-none">
                        The reply
                      </summary>
                      <p className="mt-1.5 text-xs leading-5 break-words whitespace-pre-wrap text-text-muted">
                        {result.reply}
                      </p>
                    </details>
                  )}
                </li>
              );
            })}
          </ol>
        </>
      )}
    </section>
  );
}
