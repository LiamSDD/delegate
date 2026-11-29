import type { Metadata } from "next";

import { StudioHome } from "@/components/studio/studio-home";
import { StudioUnavailable } from "@/components/studio/studio-unavailable";
import { studioPageMode } from "@/lib/studio/page-mode";
import { isAgentStudioOn } from "@/server/agents/builder";
import { isStudioReady } from "@/server/studio/deps";

export const metadata: Metadata = {
  title: "Studio",
  robots: { index: false, follow: false },
};

export default function StudioPage() {
  const mode = studioPageMode(process.env, isStudioReady());
  if (mode !== "live") return <StudioUnavailable reason={mode} />;
  return <StudioHome agents={isAgentStudioOn()} />;
}
