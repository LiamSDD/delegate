"use client";

import type { ProjectView, VersionView } from "@delegate/studio";

import { StudioPartPending } from "../studio/part-pending";

export interface AiPanelProps {
  project: ProjectView;
  version: VersionView | null;
  enabled: boolean;
}

export function AiPanel(_props: AiPanelProps) {
  return <StudioPartPending part="The assistant and AI features" />;
}
