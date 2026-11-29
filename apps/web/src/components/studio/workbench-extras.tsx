"use client";

import { type StudioPromptMode } from "@delegate/studio";
import { useCallback, useEffect, useState } from "react";

import { settingsClient } from "@/lib/studio/settings-client";

import { useStudioChat, useStudioPlan, useWorkspaceSkills } from "./prompt-modes";

export function useBookmarks(projectId: string) {
  const [bookmarks, setBookmarks] = useState<ReadonlyMap<string, string>>(new Map());
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    void settingsClient.bookmarks(projectId).then((result) => {
      if (cancelled || !result.ok) return;
      setBookmarks(new Map(result.data.bookmarks.map((entry) => [entry.versionId, entry.name])));
    });
    return () => {
      cancelled = true;
    };
  }, [projectId]);
  const onBookmark = useCallback(
    (versionId: string, name: string | null) => {
      setError(null);
      setBookmarks((current) => {
        const next = new Map(current);
        if (name === null) next.delete(versionId);
        else next.set(versionId, name);
        return next;
      });
      const done =
        name === null
          ? settingsClient.removeBookmark(projectId, versionId)
          : settingsClient.setBookmark(projectId, versionId, name);
      void done.then((result) => {
        if (result.ok) return;
        setError(result.message);
        void settingsClient.bookmarks(projectId).then((reloaded) => {
          if (reloaded.ok)
            setBookmarks(
              new Map(reloaded.data.bookmarks.map((entry) => [entry.versionId, entry.name])),
            );
        });
      });
    },
    [projectId],
  );
  return { bookmarks, onBookmark, error };
}

export function useWorkbenchExtras(projectId: string) {
  const [mode, setMode] = useState<StudioPromptMode>("build");
  const chat = useStudioChat(projectId);
  const plan = useStudioPlan(projectId);
  const skills = useWorkspaceSkills();
  const bookmarks = useBookmarks(projectId);
  return { mode, setMode, chat, plan, skills, bookmarks };
}
