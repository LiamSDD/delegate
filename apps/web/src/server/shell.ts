import { withTenant, workspaces } from "@delegate/db";
import { eq } from "drizzle-orm";

import { loggableError } from "./log-error";
import { currentGuest } from "./page-session";

export async function shellWorkspaceName(): Promise<string | null> {
  try {
    const guest = await currentGuest();
    if (guest === null) return null;
    const [row] = await withTenant(guest.app.db, guest.session.userId, (tx) =>
      tx
        .select({ name: workspaces.name })
        .from(workspaces)
        .where(eq(workspaces.id, guest.session.workspaceId)),
    );
    return row?.name ?? null;
  } catch (error: unknown) {
    console.error("shell workspace lookup failed", loggableError(error));
    return null;
  }
}
