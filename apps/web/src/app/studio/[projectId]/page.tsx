import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";

import { StudioUnavailable } from "@/components/studio/studio-unavailable";
import { isStudioEnabled } from "@/flags";

export const metadata: Metadata = {
  title: "Studio project",
  robots: { index: false, follow: false },
};

export default async function StudioProjectPage({ params }: PageProps<"/studio/[projectId]">) {
  const { projectId } = await params;
  if (!z.uuid().safeParse(projectId).success) notFound();
  return <StudioUnavailable reason={isStudioEnabled(process.env) ? "building" : "off"} />;
}
