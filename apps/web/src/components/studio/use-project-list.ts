"use client";

import { usePathname } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";

import { createStudioClient } from "@/lib/studio/api-client";
import {
  createProjectListStore,
  LOADING_PROJECTS,
  type ProjectListState,
  type ProjectListStore,
} from "@/lib/studio/project-list-store";

const LIVE_REFRESH_MS = 15_000;

let shared: ProjectListStore | undefined;

export function sharedProjectList(): ProjectListStore {
  shared ??= createProjectListStore(() => createStudioClient().listProjects());
  return shared;
}

function serverSnapshot(): ProjectListState {
  return LOADING_PROJECTS;
}

export function useProjectList(options: { live?: boolean } = {}): {
  state: ProjectListState;
  refresh: () => Promise<void>;
} {
  const store = sharedProjectList();
  const pathname = usePathname();
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, serverSnapshot);
  const live = options.live === true;

  useEffect(() => {
    store.ensure(pathname);
  }, [store, pathname]);

  useEffect(() => {
    if (!live) return;
    const refresh = () => {
      if (document.visibilityState === "visible") void store.refresh();
    };
    const timer = window.setInterval(refresh, LIVE_REFRESH_MS);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [store, live]);

  return { state, refresh: store.refresh };
}
