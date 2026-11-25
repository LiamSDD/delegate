"use client";

import type { ProjectView, VersionView } from "@delegate/studio";

import { StudioPartPending } from "../studio/part-pending";

export interface ShipPanelProps {
  project: ProjectView;
  version: VersionView | null;
  sharing: boolean;
  pullRequests: boolean;
}

export function ShipPanel(_props: ShipPanelProps) {
  return <StudioPartPending part="Download, share and pull request" />;
}
