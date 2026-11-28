import {
  createDbQuotaStore,
  createDbStudioReader,
  createDbStudioStore,
  githubInstallations,
  withTenant,
  workspaces,
} from "@delegate/db";
import {
  type PublicStudioReader,
  type QuotaStore,
  type StudioStore,
  type StudioTier,
} from "@delegate/studio";
import { and, asc, eq, isNotNull } from "drizzle-orm";

import type { AppDatabase } from "../db";
import type { GuestSession } from "../session";

export function isStudioStoreReady(): boolean {
  return true;
}

export function studioStore(app: AppDatabase, session: GuestSession): StudioStore {
  return createDbStudioStore(app.db, {
    userId: session.userId,
    workspaceId: session.workspaceId,
  });
}

export function studioReader(app: AppDatabase): PublicStudioReader {
  return createDbStudioReader(app.db);
}

export function studioQuotas(app: AppDatabase): QuotaStore {
  return createDbQuotaStore(app.db);
}

export interface StudioIdentity {
  tier: StudioTier;
  githubLogin: string | null;
}

export async function studioIdentity(
  app: AppDatabase,
  session: GuestSession,
): Promise<StudioIdentity> {
  return withTenant(app.db, session.userId, async (tx) => {
    const [workspace] = await tx
      .select({ isDemo: workspaces.isDemo })
      .from(workspaces)
      .where(eq(workspaces.id, session.workspaceId));
    const [installation] = await tx
      .select({ login: githubInstallations.githubLogin })
      .from(githubInstallations)
      .where(
        and(
          eq(githubInstallations.workspaceId, session.workspaceId),
          isNotNull(githubInstallations.githubUserId),
          isNotNull(githubInstallations.githubLogin),
        ),
      )
      .orderBy(asc(githubInstallations.createdAt))
      .limit(1);
    const githubLogin = installation?.login ?? null;
    const tier: StudioTier =
      workspace?.isDemo === false ? "member" : githubLogin === null ? "guest" : "connected";
    return { tier, githubLogin };
  });
}

export async function connectedGithubLogin(
  app: AppDatabase,
  session: GuestSession,
): Promise<string | undefined> {
  return (await studioIdentity(app, session)).githubLogin ?? undefined;
}
