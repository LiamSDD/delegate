"use client";

import type { MissionPanelProps } from "../run/panels/types";
import { StudioRunPanel } from "../run/studio-run-panel";

export function StudioShipRunPanel(props: MissionPanelProps) {
  return <StudioRunPanel {...props} />;
}
