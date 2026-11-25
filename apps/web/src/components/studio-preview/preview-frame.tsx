"use client";

import type { FrameMessage, PreviewBundle } from "@delegate/studio";

import { StudioPartPending } from "../studio/part-pending";

export interface PreviewFrameProps {
  bundle: PreviewBundle | null;
  path: string;
  width: "phone" | "tablet" | "desktop";
  selectable: boolean;
  highlight?: { pageId: string; blockId: string | null };
  onMessage?: (message: FrameMessage) => void;
}

export function PreviewFrame(_props: PreviewFrameProps) {
  return <StudioPartPending part="The live preview" />;
}
