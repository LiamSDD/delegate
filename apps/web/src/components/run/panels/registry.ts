import { AGENT_REPLY_KIND } from "@delegate/runtime";

import { StudioCodeRunPanel } from "../../studio-code/code-run-panel";
import { StudioShipRunPanel } from "../../studio-ship/ship-run-panel";
import { AgentReplyPanel } from "../agent-reply-panel";
import { BuildBatchPanel } from "../build-batch-panel";
import { StudioRunPanel } from "../studio-run-panel";
import type { MissionPanel } from "./types";

export type { MissionPanel, MissionPanelProps } from "./types";

const studio: MissionPanel = {
  tabLabel: () => "Studio",
  hasDeliverable: (state) => state?.studio?.version !== undefined,
  Panel: StudioRunPanel,
};

const studioShip: MissionPanel = {
  tabLabel: (state) => (state?.studio?.ship?.status === "pending" ? "Review & ship" : "Ship"),
  hasDeliverable: (state) => state?.studio?.ship !== undefined,
  Panel: StudioShipRunPanel,
};

const customAgent: MissionPanel = {
  tabLabel: () => "Reply",
  hasDeliverable: (state) =>
    Object.values(state?.artifacts ?? {}).some((artifact) => artifact.kind === AGENT_REPLY_KIND),
  Panel: AgentReplyPanel,
};

const studioCode: MissionPanel = {
  tabLabel: () => "Build",
  hasDeliverable: (state) => state?.studio?.code?.version !== undefined,
  Panel: StudioCodeRunPanel,
};

const buildBatch: MissionPanel = {
  tabLabel: () => "Builds",
  hasDeliverable: () => true,
  Panel: BuildBatchPanel,
};

export const MISSION_PANELS: Readonly<Record<string, MissionPanel>> = {
  studio,
  "studio-ship": studioShip,
  "custom-agent": customAgent,
  "studio-code": studioCode,
  "build-batch": buildBatch,
};

export function missionPanel(missionId: string): MissionPanel | undefined {
  return Object.hasOwn(MISSION_PANELS, missionId) ? MISSION_PANELS[missionId] : undefined;
}
