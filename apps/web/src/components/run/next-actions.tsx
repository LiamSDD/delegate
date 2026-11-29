"use client";

import { studioPath } from "@delegate/studio";
import { RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { isStudioEnabled } from "@/flags";
import { type NextAction, RUNNABLE_MISSION_IDS, type RunnableMissionId } from "@/lib/m2-contract";
import { startRun } from "@/lib/runs/start-run";
import { createStudioClient } from "@/lib/studio/api-client";

import { BuildItButton } from "./build-it-button";
import { actionButton, panelTitle, primaryButton } from "./primitives";

function isRunnable(id: string): id is RunnableMissionId {
  return id !== "build-agent" && (RUNNABLE_MISSION_IDS as readonly string[]).includes(id);
}

export const STUDIO_BUILD_ACTION_ID = "studio-build-from-run";

const STUDIO_SOURCE_MISSIONS: Readonly<Record<string, string>> = {
  "automation-audit": "A one-page site that presents the cited findings of this audit",
  "custom-goal": "A one-page site that presents the cited findings of this goal brief",
};

export function studioBuildAction(
  missionId: string,
  completed: boolean,
  studio: boolean,
): NextAction | null {
  const brief = STUDIO_SOURCE_MISSIONS[missionId];
  if (!studio || !completed || brief === undefined) return null;
  return {
    id: STUDIO_BUILD_ACTION_ID,
    missionId: "studio",
    input: { brief },
    label: "Build a site from this",
    description:
      "Starts a Studio project. The server rebuilds the facts from this run's cited claims; nothing is copied from this page.",
    available: true,
  };
}

export function nextActionsFor(
  missionId: string,
  url: string | null,
  completed: boolean,
  reported: readonly NextAction[],
  studio: boolean = isStudioEnabled({}),
): NextAction[] {
  const build = studioBuildAction(missionId, completed, studio);
  return [...coreActions(missionId, url, completed, reported), ...(build === null ? [] : [build])];
}

function coreActions(
  missionId: string,
  url: string | null,
  completed: boolean,
  reported: readonly NextAction[],
): NextAction[] {
  if (reported.length > 0) return [...reported];
  if (missionId === "company-xray" && completed && url !== null) {
    return [
      {
        id: "run-automation-audit",
        missionId: "automation-audit",
        input: { url },
        label: "Run AI Automation Audit",
        available: true,
      },
    ];
  }
  return [];
}

export function NextActions({ runId, actions }: { runId: string; actions: readonly NextAction[] }) {
  const router = useRouter();
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const runnable = actions.filter((action) => isRunnable(action.missionId));
  const builds = actions.filter((action) => action.missionId === "build-agent" && action.available);
  const topBuild = builds[0];
  const studioBuild = actions.find((action) => action.id === STUDIO_BUILD_ACTION_ID);
  if (runnable.length === 0 && builds.length === 0 && studioBuild === undefined) return null;

  return (
    <div data-print="hide" className="card flex flex-col gap-3 p-4">
      <p className={panelTitle}>Next actions</p>
      <div className="flex flex-wrap items-center gap-2">
        {runnable.map((action, index) => {
          const url = typeof action.input.url === "string" ? action.input.url : null;
          const key = action.id;
          return (
            <button
              key={key}
              type="button"
              disabled={!action.available || url === null || pending !== null}
              title={action.description}
              onClick={() => {
                if (url === null || !isRunnable(action.missionId)) return;
                setPending(key);
                setError(null);
                void startRun({
                  missionId: action.missionId,
                  input: { url },
                  parentRunId: runId,
                }).then((result) => {
                  if (result.ok) {
                    router.push(`/runs/${result.runId}`);
                    return;
                  }
                  setPending(null);
                  setError(result.message);
                });
              }}
              className={index === 0 && topBuild === undefined ? primaryButton : actionButton}
            >
              {pending === key ? (
                <RefreshCw className="size-3.5 motion-safe:animate-spin" aria-hidden="true" />
              ) : null}
              {action.label}
            </button>
          );
        })}
        {studioBuild === undefined ? null : (
          <button
            type="button"
            disabled={pending !== null}
            title={studioBuild.description}
            onClick={() => {
              const brief = studioBuild.input.brief;
              if (typeof brief !== "string") return;
              setPending(studioBuild.id);
              setError(null);
              void createStudioClient()
                .createProject({ brief, fromRunId: runId })
                .then((result) => {
                  if (result.ok) {
                    router.push(studioPath(result.data.projectId));
                    return;
                  }
                  setPending(null);
                  setError(result.error.message);
                });
            }}
            className={
              runnable.length === 0 && topBuild === undefined ? primaryButton : actionButton
            }
          >
            {pending === studioBuild.id ? (
              <RefreshCw className="size-3.5 motion-safe:animate-spin" aria-hidden="true" />
            ) : null}
            {studioBuild.label}
          </button>
        )}
        {topBuild === undefined ? null : (
          <>
            <BuildItButton
              action={topBuild}
              runId={runId}
              primary
              label={`Build it: ${typeof topBuild.input.name === "string" ? topBuild.input.name : "top opportunity"}`}
            />
            {builds.length > 1 ? (
              <span className="text-xs text-text-subtle">
                +{builds.length - 1} more on the opportunity cards
              </span>
            ) : null}
          </>
        )}
      </div>
      {error === null ? null : (
        <p
          role="alert"
          className="rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger"
        >
          {error}
        </p>
      )}
    </div>
  );
}
