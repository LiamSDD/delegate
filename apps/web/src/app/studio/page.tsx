import type { Metadata } from "next";

import { StudioUnavailable } from "@/components/studio/studio-unavailable";
import { isStudioEnabled } from "@/flags";

export const metadata: Metadata = {
  title: "Studio",
  robots: { index: false, follow: false },
};

export default function StudioPage() {
  return <StudioUnavailable reason={isStudioEnabled(process.env) ? "building" : "off"} />;
}
