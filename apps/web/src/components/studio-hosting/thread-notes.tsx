"use client";

import type { HostingTier, ProjectHosting } from "@delegate/studio";
import { useCallback, useEffect, useState } from "react";

import { hostingClient, isActiveDeploy } from "@/lib/studio/hosting-client";

import { autoDeployNotes } from "./deploy-panel";

const POLL_MS = 5_000;

export function AutoDeployNotes({
  tier,
  projectId,
  refreshKey,
}: {
  tier: HostingTier;
  projectId: string;
  refreshKey?: string | null;
}) {
  const [state, setState] = useState<ProjectHosting | null>(null);
  const load = useCallback(() => {
    void hostingClient.state(tier, projectId).then((result) => {
      if (result.ok) setState(result.data);
    });
  }, [tier, projectId]);
  useEffect(load, [load, refreshKey]);
  const active =
    state?.deploys.some((deploy) => deploy.trigger === "auto" && isActiveDeploy(deploy)) === true;
  const watching = state?.target?.autoDeploy === true;
  useEffect(() => {
    if (!active && !watching) return;
    const timer = setInterval(load, POLL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [active, watching, load]);
  const notes = state === null ? [] : autoDeployNotes(state.deploys).slice(0, 5).reverse();
  if (notes.length === 0) return null;
  return (
    <ul aria-label="Automatic deploys" className="stagger flex min-w-0 flex-col gap-1.5">
      {notes.map((note) => (
        <li
          key={note.id}
          className="card-muted min-w-0 px-3 py-2 text-xs break-words text-text-muted"
        >
          {note.text}{" "}
          {note.url === null ? null : (
            <a
              href={note.url}
              target="_blank"
              rel="noopener noreferrer"
              className="font-mono break-all text-text underline underline-offset-4"
            >
              {note.url.replace(/^https:\/\//, "")}
            </a>
          )}
        </li>
      ))}
    </ul>
  );
}
