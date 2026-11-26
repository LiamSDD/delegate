import type { StudioBackend } from "@delegate/mcp-server";

import type { ApiDeps } from "../api";
import type { AppDatabase } from "../db";
import type { GuestSession } from "../session";

export interface StudioMcpContext {
  app: AppDatabase;
  session: GuestSession;
  deps: ApiDeps;
  origin: string;
  ip: string;
}

export function studioMcpBackend(_context: StudioMcpContext): StudioBackend | undefined {
  return undefined;
}
