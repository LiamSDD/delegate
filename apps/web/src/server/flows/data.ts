import { z } from "zod";

export const DataChangeOpSchema = z.enum(["insert", "update", "delete"]);
export type DataChangeOp = z.infer<typeof DataChangeOpSchema>;

export interface ProjectDataRequest {
  projectId: string;
  table: string;
  action: "query" | "insert" | "update" | "delete";
  payload: unknown;
}

export interface ProjectDataPort {
  run(
    tenant: { workspaceId: string; userId: string },
    request: ProjectDataRequest,
  ): Promise<unknown>;
}

const holder = globalThis as typeof globalThis & { __delegateProjectDataPort?: ProjectDataPort };

export function registerProjectDataPort(port: ProjectDataPort | null): void {
  if (port === null) delete holder.__delegateProjectDataPort;
  else holder.__delegateProjectDataPort = port;
}

export function projectDataPort(): ProjectDataPort | null {
  return holder.__delegateProjectDataPort ?? null;
}
