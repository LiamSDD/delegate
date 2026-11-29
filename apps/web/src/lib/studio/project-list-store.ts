import type { ProjectCard, ProjectList } from "@delegate/studio";

import type { StudioClientError, StudioResult } from "./api-client";

export type ProjectListState =
  | { kind: "loading" }
  | { kind: "error"; error: StudioClientError }
  | { kind: "ready"; list: ProjectList };

export interface ProjectListStore {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => ProjectListState;
  ensure: (key: string) => void;
  refresh: () => Promise<void>;
}

export const LOADING_PROJECTS: ProjectListState = { kind: "loading" };

export function createProjectListStore(
  load: () => Promise<StudioResult<ProjectList>>,
): ProjectListStore {
  let state: ProjectListState = LOADING_PROJECTS;
  let key: string | null = null;
  let inflight: Promise<void> | null = null;
  let again = false;
  const listeners = new Set<() => void>();
  const publish = (next: ProjectListState) => {
    state = next;
    for (const listener of listeners) listener();
  };
  const fetchNow = (): Promise<void> => {
    if (inflight !== null) return inflight;
    inflight = load()
      .then((result) => {
        if (result.ok) publish({ kind: "ready", list: result.data });
        else if (state.kind !== "ready") publish({ kind: "error", error: result.error });
      })
      .catch(() => undefined)
      .finally(() => {
        inflight = null;
        if (again) {
          again = false;
          void fetchNow();
        }
      });
    return inflight;
  };
  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => state,
    ensure: (next) => {
      if (key === next && (inflight !== null || state.kind === "ready")) return;
      const changed = key !== null && key !== next;
      key = next;
      if (inflight !== null && changed) again = true;
      else void fetchNow();
    },
    refresh: () => {
      if (state.kind === "error") publish(LOADING_PROJECTS);
      return fetchNow();
    },
  };
}

type KitProject = ProjectList["projects"][number];
type CodeProject = NonNullable<ProjectList["code"]>["projects"][number];

interface EntryBase {
  id: string;
  name: string;
  updatedAt: string;
  activeRunId: string | null;
  expiresAt: string | null;
}

export type ProjectEntry =
  | (EntryBase & { tier: "kit"; project: KitProject; card: ProjectCard | undefined })
  | (EntryBase & { tier: "code"; project: CodeProject });

export function projectEntries(list: ProjectList): ProjectEntry[] {
  const kit: ProjectEntry[] = list.projects.map((project) => ({
    tier: "kit",
    id: project.id,
    name: project.name,
    updatedAt: project.updatedAt,
    activeRunId: project.activeRunId,
    expiresAt: project.expiresAt,
    project,
    card: list.cards?.[project.id],
  }));
  const code: ProjectEntry[] = (list.code?.projects ?? []).map((project) => ({
    tier: "code",
    id: project.id,
    name: project.name,
    updatedAt: project.updatedAt,
    activeRunId: project.activeRunId,
    expiresAt: project.expiresAt,
    project,
  }));
  return [...kit, ...code].sort(
    (a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id),
  );
}

export function codeAllowance(
  list: ProjectList,
): { used: number; limit: number; full: boolean } | null {
  if (list.code === undefined) return null;
  return { used: list.code.used, limit: list.code.limit, full: list.code.used >= list.code.limit };
}
