import { CODE_STEP_IDS, type CodeStepId } from "@delegate/studio";

import type { CodeThreadEntry } from "./thread";

export type TurnStatus = "pending" | "running" | "done" | "warning" | "failed";

export const CODE_STEP_LABELS: Readonly<Record<CodeStepId, string>> = {
  plan: "Plan the files",
  write: "Write each file",
  verify: "Install, type-check, build and test",
  fix: "Fix what the checks named",
  finalise: "Save the version",
};

export function stepStatus(state: CodeThreadEntry["steps"][CodeStepId]): TurnStatus {
  if (state === "running") return "running";
  if (state === "done") return "done";
  if (state === "failed") return "failed";
  return "pending";
}

export function turnStatus(entry: CodeThreadEntry): TurnStatus {
  if (!entry.finished) return "running";
  if (entry.failure !== null || entry.version === null) return "failed";
  if (entry.version.status === "failed") return "failed";
  if (entry.version.status === "partial") return "warning";
  return "done";
}

export function versionOutcome(version: NonNullable<CodeThreadEntry["version"]>): string {
  if (version.status === "failed") return "build failed";
  if (version.files.default > 0)
    return `${String(version.files.default)} ${version.files.default === 1 ? "stub" : "stubs"} written by code`;
  if (version.status === "partial") return "checks still open";
  return "checks passed";
}

export function turnSummary(entry: CodeThreadEntry): string {
  if (!entry.finished) {
    const running = CODE_STEP_IDS.find((id) => entry.steps[id] === "running");
    const written = entry.files.length;
    if (running === "write" && written > 0) return `Writing files · ${String(written)} so far`;
    return running === undefined ? "Starting the build" : `${CODE_STEP_LABELS[running]}…`;
  }
  if (entry.version !== null)
    return `Built v${String(entry.version.number)} · ${String(entry.version.files.total)} files · ${versionOutcome(entry.version)}`;
  return entry.failure === null ? "Stopped without a new version" : "No new version";
}

export function stubPaths(entry: CodeThreadEntry): string[] {
  return entry.files.filter((file) => file.source === "default").map((file) => file.path);
}

export function latestChecks(
  thread: readonly CodeThreadEntry[],
  versionId: string | null,
): CodeThreadEntry | null {
  const withChecks = thread.filter((entry) => entry.checks !== null);
  if (versionId !== null) {
    const exact = withChecks.find((entry) => entry.version?.versionId === versionId);
    if (exact !== undefined) return exact;
  }
  return withChecks.at(-1) ?? null;
}
