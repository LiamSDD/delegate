"use client";

import { isBuildableStep } from "@/lib/runs/buildable";
import { planStepKey } from "@/lib/runs/build-review";

import { BuildReview, type ReviewItem } from "./opportunity-review-card";
import { useBuilds } from "./use-builds";

export const AUTOPILOT_BUILD_COPY = {
  heading: "Build this as code",
  intro:
    "Build writes the product step as a real project and checks it in a sandbox. It runs as its own build, beside the steps Autopilot launches.",
} as const;

export interface BuildableNode {
  nodeId: string;
  missionId: string;
  label: string;
}

export function autopilotBuildItems(
  runId: string,
  nodes: readonly BuildableNode[],
  goal: string | null,
): ReviewItem[] {
  return nodes
    .filter((node) => isBuildableStep("autopilot", { objective: node.label }, node.missionId))
    .map((node) => ({
      key: planStepKey(runId, node.nodeId),
      title: goal ?? node.label,
      detail: node.label,
      body: { kind: "plan-step", stepId: node.nodeId },
    }));
}

export function AutopilotBuildReview({
  runId,
  nodes,
  goal,
}: {
  runId: string;
  nodes: readonly BuildableNode[];
  goal: string | null;
}) {
  const items = autopilotBuildItems(runId, nodes, goal);
  const actions = useBuilds(runId, {}, items.length > 0);
  if (items.length === 0) return null;
  return (
    <BuildReview
      items={items}
      actions={actions}
      heading={AUTOPILOT_BUILD_COPY.heading}
      intro={AUTOPILOT_BUILD_COPY.intro}
    />
  );
}
