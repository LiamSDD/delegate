import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { DeleteDataForm } from "@/components/settings/delete-data-form";
import { SettingsFrame } from "@/components/settings/settings-frame";
import { WorkspaceSettings } from "@/components/settings/workspace-settings";
import { isStudioSettingsEnabled } from "@/flags";
import { DELETE_CONFIRMATION } from "@/server/data/delete";
import { currentGuest } from "@/server/page-session";
import { workspaceSettingsView } from "@/server/workspace-profile-api";

export const metadata: Metadata = { title: "Workspace" };

export const dynamic = "force-dynamic";

export default async function WorkspacePage() {
  if (!isStudioSettingsEnabled(process.env, "workspaceSettings")) notFound();
  const guest = await currentGuest();
  const view =
    guest === null
      ? {
          profile: {
            workspaceId: "00000000-0000-4000-8000-000000000000",
            name: "Workspace",
            instructions: "",
          },
          skills: [],
        }
      : await workspaceSettingsView(guest.app, guest.session);
  return (
    <SettingsFrame
      current="/settings/workspace"
      title="Workspace name, instructions and skills"
      summary="Set the name and the instructions every project follows, add skills your prompts can call with /, or delete this workspace's data."
    >
      <WorkspaceSettings
        initial={view}
        deleteForm={<DeleteDataForm phrase={DELETE_CONFIRMATION} disabled={guest === null} />}
      />
    </SettingsFrame>
  );
}
