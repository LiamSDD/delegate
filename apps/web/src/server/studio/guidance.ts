import {
  getProjectSettings,
  getWorkspaceProfile,
  listSkills,
  type SettingsTenant,
} from "@delegate/db/studio-settings";
import { applySkills, composeGuidance, type StudioGuidance } from "@delegate/studio";

import type { AppDatabase } from "../db";
import type { GuestSession } from "../session";

export interface ResolvedGuidance {
  text: string;
  guidance: StudioGuidance | undefined;
}

export function tenantOf(session: GuestSession): SettingsTenant {
  return { userId: session.userId, workspaceId: session.workspaceId };
}

export async function workspaceInstructions(
  app: AppDatabase,
  session: GuestSession,
): Promise<string> {
  const profile = await getWorkspaceProfile(app.db, tenantOf(session));
  return profile?.instructions ?? "";
}

export async function resolveGuidance(
  app: AppDatabase,
  session: GuestSession,
  input: { projectId: string | null; text: string },
): Promise<ResolvedGuidance> {
  const tenant = tenantOf(session);
  const [profile, settings, skills] = await Promise.all([
    getWorkspaceProfile(app.db, tenant),
    input.projectId === null
      ? Promise.resolve(null)
      : getProjectSettings(app.db, tenant, input.projectId),
    listSkills(app.db, tenant),
  ]);
  const matched = applySkills(input.text, skills);
  return {
    text: matched.text,
    guidance: composeGuidance({
      workspaceInstructions: profile?.instructions ?? "",
      projectInstructions: settings?.instructions ?? "",
      skills: matched.skills,
    }),
  };
}
