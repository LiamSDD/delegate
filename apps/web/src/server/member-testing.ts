import { randomUUID } from "node:crypto";

import { mintApiToken } from "@delegate/db";

import { type AppDatabase, createPgliteAppDatabase } from "./db";
import { type GuestSession } from "./session";

export interface WorkspaceWithMember {
  database: AppDatabase;
  owner: GuestSession;
  member: GuestSession;
  memberToken: string;
}

export async function workspaceWithMember(
  role: "admin" | "operator" | "viewer",
): Promise<WorkspaceWithMember> {
  const member = randomUUID();
  const minted = mintApiToken();
  const ids = { owner: "", workspaceId: "" };
  const database = await createPgliteAppDatabase({
    prepare: async (client) => {
      const created = await client.query<{ user_id: string; workspace_id: string }>(
        "select user_id, workspace_id from create_guest_workspace()",
      );
      ids.owner = created.rows[0]?.user_id ?? "";
      ids.workspaceId = created.rows[0]?.workspace_id ?? "";
      await client.query("insert into users (id, display_name) values ($1, $2)", [member, role]);
      await client.query("insert into members (workspace_id, user_id, role) values ($1, $2, $3)", [
        ids.workspaceId,
        member,
        role,
      ]);
      await client.query(
        "insert into api_tokens (workspace_id, created_by, name, prefix, token_hash) values ($1, $2, $3, $4, $5)",
        [ids.workspaceId, member, role, minted.prefix, minted.tokenHash],
      );
    },
  });
  return {
    database,
    owner: { userId: ids.owner, workspaceId: ids.workspaceId },
    member: { userId: member, workspaceId: ids.workspaceId },
    memberToken: minted.token,
  };
}
