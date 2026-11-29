import { StudioNotImplementedError, type KitCatalogue } from "@delegate/studio";
import { createKitCompiler, isKitReady } from "@delegate/studio-kit";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";

import { CodeWorkbench } from "@/components/studio-code/code-workbench";
import { StudioUnavailable } from "@/components/studio/studio-unavailable";
import { Workbench } from "@/components/studio/workbench";
import { isStudioEnabled, STUDIO_SETTINGS } from "@/flags";
import { studioPageMode } from "@/lib/studio/page-mode";
import { workbenchFeatures } from "@/lib/studio/workbench-features";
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
    return (
      <CodeWorkbench
        key={projectId}
        page={code}
        features={{
          embeds: isStudioEnabled(process.env, "embeds"),
          hosting: isStudioEnabled(process.env, "hosting"),
          hostedApps: isStudioEnabled(process.env, "hostedApps"),
          data: isStudioEnabled(process.env, "projectData"),
          users: isStudioEnabled(process.env, "appUsers"),
          storage: isStudioEnabled(process.env, "appStorage"),
          integrations: isStudioEnabled(process.env, "integrations"),
          settings: STUDIO_SETTINGS.projectSettings,
        }}
      />
    );
  const version = (await searchParams).version;
  const initialVersionId =
    typeof version === "string" && z.uuid().safeParse(version).success ? version : null;
  return (
    <Workbench
      key={projectId}
      projectId={projectId}
      initialVersionId={initialVersionId}
      catalogue={kitCatalogue()}
      features={workbenchFeatures()}
    />
  );
}
