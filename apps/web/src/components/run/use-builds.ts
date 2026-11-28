"use client";

import { type Dispatch, useCallback, useEffect, useReducer } from "react";

import {
  BUILD_REVIEW_COPY,
  BuildAllStartedSchema,
  BuildErrorSchema,
  BuildQueuedSchema,
  BuildStartedSchema,
  BuildStatusResponseSchema,
  buildableKeys,
  hasOpenBuilds,
  initialReview,
  type ReviewAction,
  type ReviewState,
  reviewReducer,
  type RowBuild,
} from "@/lib/runs/build-review";

export type BuildRequestBody =
  { kind: "opportunity"; opportunityId: string } | { kind: "plan-step"; stepId: string };

export interface BuildActions {
  state: ReviewState;
  dispatch: Dispatch<ReviewAction>;
  build: (key: string, body: BuildRequestBody) => void;
  buildAll: (keys: readonly string[]) => void;
}

const POLL_MS = 10_000;

async function refusal(response: Response): Promise<string> {
  const parsed = BuildErrorSchema.safeParse(await response.json().catch(() => null));
  return parsed.success ? parsed.data.error.message : BUILD_REVIEW_COPY.busy;
}

async function post(path: string, body: unknown): Promise<Response> {
  return fetch(path, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

export function useBuilds(
  runId: string,
  buildsByKey: Readonly<Record<string, RowBuild>> = {},
  enabled = true,
): BuildActions {
  const [state, dispatch] = useReducer(reviewReducer, buildsByKey, initialReview);
  const open = hasOpenBuilds(state);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const load = () => {
      fetch(`/api/runs/${runId}/build`, { credentials: "same-origin" })
        .then(async (response) =>
          response.ok ? BuildStatusResponseSchema.safeParse(await response.json()) : null,
        )
        .then((parsed) => {
          if (!cancelled && parsed?.success === true)
            dispatch({ type: "status", status: parsed.data });
        })
        .catch(() => undefined);
    };
    load();
    if (!open)
      return () => {
        cancelled = true;
      };
    const timer = setInterval(load, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [runId, open, enabled]);

  const build = useCallback(
    (key: string, body: BuildRequestBody) => {
      dispatch({ type: "starting", keys: [key] });
      post(`/api/runs/${runId}/build`, body)
        .then(async (response) => {
          const raw: unknown = await response
            .clone()
            .json()
            .catch(() => null);
          const queued = BuildQueuedSchema.safeParse(raw);
          if (response.status === 202 && queued.success) {
            dispatch({
              type: "queued",
              key,
              position: queued.data.position,
              batchRunId: queued.data.batchRunId,
            });
            return;
          }
          const started = BuildStartedSchema.safeParse(raw);
          if (response.ok && started.success) {
            dispatch({ type: "started", key, runId: started.data.runId });
            return;
          }
          dispatch({ type: "refused", keys: [key], message: await refusal(response) });
        })
        .catch(() => {
          dispatch({ type: "refused", keys: [key], message: BUILD_REVIEW_COPY.unreachable });
        });
    },
    [runId],
  );

  const buildAll = useCallback(
    (keys: readonly string[]) => {
      const chosen = buildableKeys(state, keys);
      if (chosen.length === 0) return;
      dispatch({ type: "starting", keys: chosen });
      post(`/api/runs/${runId}/build-all`, { keys: chosen })
        .then(async (response) => {
          const started = BuildAllStartedSchema.safeParse(
            await response
              .clone()
              .json()
              .catch(() => null),
          );
          if (response.ok && started.success) {
            dispatch({ type: "batch", keys: chosen, batchRunId: started.data.batchRunId });
            return;
          }
          dispatch({ type: "refused", keys: chosen, message: await refusal(response) });
        })
        .catch(() => {
          dispatch({ type: "refused", keys: chosen, message: BUILD_REVIEW_COPY.unreachable });
        });
    },
    [runId, state],
  );

  return { state, dispatch, build, buildAll };
}
