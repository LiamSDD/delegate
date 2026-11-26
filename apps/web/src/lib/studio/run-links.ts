import type { RunEvent, RunState } from "@delegate/runtime";
import { studioPath } from "@delegate/studio";
import { z } from "zod";

const InputProjectSchema = z.object({ projectId: z.uuid() });

export interface StudioRunLinks {
  projectId: string;
  workbenchHref: string;
  branchFrom: string | null;
}

export function studioRunLinks(
  events: readonly RunEvent[],
  state: RunState | null,
): StudioRunLinks | null {
  const version = state?.studio?.version;
  const created = events.find((event) => event.type === "run.created");
  const input =
    created?.type === "run.created" ? InputProjectSchema.safeParse(created.payload.input) : null;
  const projectId = version?.projectId ?? (input?.success === true ? input.data.projectId : null);
  if (projectId === null) return null;
  return {
    projectId,
    workbenchHref:
      version === undefined ? studioPath(projectId) : studioPath(projectId, version.versionId),
    branchFrom: version?.versionId ?? null,
  };
}
