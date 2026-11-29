import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { DeleteDataForm } from "@/components/settings/delete-data-form";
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
    <div className="mx-auto flex max-w-content min-w-0 flex-col gap-10 px-4 pt-16 pb-24 sm:px-6 md:pt-24">
      <header className="flex flex-col gap-4">
        <p className="font-mono text-2xs tracking-label text-text-subtle uppercase">
          <Link href="/settings" className="hover:text-text">
            Settings
          </Link>{" "}
          <span aria-hidden="true">/</span> Workspace
        </p>
        <h1 className="font-serif text-display-md tracking-display text-balance">Workspace</h1>
        <p className="max-w-2xl text-md text-text-muted text-pretty">
          Its name, the instructions every project follows, the skills your prompts can call with /,
          and your data.
        </p>
      </header>
      <WorkspaceSettings
        initial={view}
        deleteForm={<DeleteDataForm phrase={DELETE_CONFIRMATION} disabled={guest === null} />}
      />
    </div>
  );
}
