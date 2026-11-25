import type { RunEvent, RunState } from "@delegate/runtime";
import type { ComponentType } from "react";

export interface MissionPanelProps {
  runId: string;
  events: readonly RunEvent[];
  state: RunState | null;
  running: boolean;
}

export interface MissionPanel {
  tabLabel(state: RunState | null): string;
  hasDeliverable(state: RunState | null): boolean;
  Panel: ComponentType<MissionPanelProps>;
}
