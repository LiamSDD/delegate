import { StudioShipRunPanel } from "../../studio-ship/ship-run-panel";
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

export const MISSION_PANELS: Readonly<Record<string, MissionPanel>> = {
  studio,
  "studio-ship": studioShip,
};

export function missionPanel(missionId: string): MissionPanel | undefined {
  return Object.hasOwn(MISSION_PANELS, missionId) ? MISSION_PANELS[missionId] : undefined;
}
