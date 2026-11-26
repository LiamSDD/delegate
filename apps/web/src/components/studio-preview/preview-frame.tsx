"use client";

import type { FrameMessage, FrameSource } from "@delegate/studio";

import { StudioPartPending } from "../studio/part-pending";

export interface PreviewFrameProps {
  source: FrameSource | null;
  path: string;
  width: "phone" | "tablet" | "desktop";
  selectable: boolean;
  highlight?: { pageId: string; blockId: string | null };
  onMessage?: (message: FrameMessage) => void;
}

export function PreviewFrame(_props: PreviewFrameProps) {
  return <StudioPartPending part="The live preview" />;
}
