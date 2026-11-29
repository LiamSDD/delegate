import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";

import { FullPreview } from "@/components/studio-preview/full-preview";
import { StudioUnavailable } from "@/components/studio/studio-unavailable";
import { studioPageMode } from "@/lib/studio/page-mode";
import { isStudioReady } from "@/server/studio/deps";

export const metadata: Metadata = {
  title: "Studio preview",
  robots: { index: false, follow: false },
};

const PAGE_PATH = /^\/[A-Za-z0-9/_-]{0,200}$/;

export default async function StudioPreviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { projectId } = await params;
  if (!z.uuid().safeParse(projectId).success) notFound();
  const mode = studioPageMode(process.env, isStudioReady());
  if (mode !== "live") return <StudioUnavailable reason={mode} />;
  const query = await searchParams;
  const versionId =
    typeof query.version === "string" && z.uuid().safeParse(query.version).success
      ? query.version
      : null;
  const path = typeof query.path === "string" && PAGE_PATH.test(query.path) ? query.path : "/";
  return <FullPreview projectId={projectId} versionId={versionId} path={path} />;
}
