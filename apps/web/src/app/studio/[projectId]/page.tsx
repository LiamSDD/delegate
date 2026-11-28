import { StudioNotImplementedError, type KitCatalogue } from "@delegate/studio";
import { createKitCompiler, isKitReady } from "@delegate/studio-kit";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";

import { CodeProjectView } from "@/components/studio-code/code-project-view";
import { StudioUnavailable } from "@/components/studio/studio-unavailable";
import { Workbench } from "@/components/studio/workbench";
import { isStudioEnabled } from "@/flags";
import { studioPageMode } from "@/lib/studio/page-mode";
import { currentGuest } from "@/server/page-session";
import { findCodeProjectPage } from "@/server/studio/code-project-page";
import { isStudioReady } from "@/server/studio/deps";

export const metadata: Metadata = {
  title: "Studio project",
  robots: { index: false, follow: false },
};

function kitCatalogue(): KitCatalogue | null {
  if (!isKitReady()) return null;
  try {
    return createKitCompiler().catalogue();
  } catch (error: unknown) {
    if (error instanceof StudioNotImplementedError) return null;
    throw error;
  }
}

export default async function StudioProjectPage({
  params,
  searchParams,
}: PageProps<"/studio/[projectId]">) {
  const { projectId } = await params;
  if (!z.uuid().safeParse(projectId).success) notFound();
  const mode = studioPageMode(process.env, isStudioReady());
  if (mode !== "live") return <StudioUnavailable reason={mode} />;
  const guest = await currentGuest();
  const code =
    guest === null ? null : await findCodeProjectPage(guest.app, guest.session, projectId);
  if (code !== null)
    return <CodeProjectView page={code} embeds={isStudioEnabled(process.env, "embeds")} />;
  const version = (await searchParams).version;
  const initialVersionId =
    typeof version === "string" && z.uuid().safeParse(version).success ? version : null;
  return (
    <Workbench
      key={projectId}
      projectId={projectId}
      initialVersionId={initialVersionId}
      catalogue={kitCatalogue()}
      features={{
        ai: isStudioEnabled(process.env, "aiGateway"),
        sharing: isStudioEnabled(process.env, "sharing"),
        pullRequests: isStudioEnabled(process.env, "pullRequests"),
        embeds: isStudioEnabled(process.env, "embeds"),
      }}
    />
  );
}
