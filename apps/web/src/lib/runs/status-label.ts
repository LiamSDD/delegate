import type { RunStatus } from "@delegate/runtime";

import type { OutcomeKind } from "./run-view";

export type StatusTone = "neutral" | "accent" | "success" | "warning" | "danger";

export interface StatusLabel {
  label: string;
  tone: StatusTone;
}

export const RUN_STATUS_LABEL: Record<RunStatus, StatusLabel> = {
  planning: { label: "Planning", tone: "accent" },
  awaiting_plan_approval: { label: "Awaiting plan approval", tone: "warning" },
  running: { label: "Running", tone: "accent" },
  awaiting_approval: { label: "Needs approval", tone: "warning" },
  completed: { label: "Completed", tone: "success" },
  failed: { label: "Failed", tone: "danger" },
};

export const OUTCOME_LABEL: Partial<Record<OutcomeKind, StatusLabel>> = {
  cancelled: { label: "Stopped", tone: "neutral" },
  budget: { label: "Budget hit", tone: "warning" },
  policy: { label: "Policy denied", tone: "danger" },
  capacity: { label: "No capacity", tone: "warning" },
  site_unreachable: { label: "Site unreachable", tone: "warning" },
  invalid_input: { label: "Input rejected", tone: "neutral" },
  synthesis_invalid: { label: "Deliverable invalid", tone: "danger" },
  plan_rejected: { label: "Plan rejected", tone: "neutral" },
  unsupported: { label: "Unverified", tone: "warning" },
  worker_lost: { label: "Worker lost", tone: "danger" },
  runtime_unavailable: { label: "Not started", tone: "neutral" },
};

export function runStatusLabel(status: RunStatus, outcome: OutcomeKind | null): StatusLabel {
  return (outcome === null ? undefined : OUTCOME_LABEL[outcome]) ?? RUN_STATUS_LABEL[status];
}

export const BADGE_CLASS: Record<StatusTone, string> = {
  neutral: "badge",
  accent: "badge badge-accent",
  success: "badge badge-success",
  warning: "badge badge-warning",
  danger: "badge badge-danger",
};
