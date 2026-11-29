"use client";

import { studioPath, type FrameMessage, type PreviewBundle } from "@delegate/studio";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";

import { createStudioClient } from "@/lib/studio/api-client";
import { errorNotice, type Notice } from "@/lib/studio/notices";

import { StudioNotice } from "../studio/notice";
import { PreviewControls } from "../studio/preview-pane";
import { PreviewFrame } from "./preview-frame";

type State =
  | { kind: "loading" }
  | { kind: "error"; notice: Notice }
  | { kind: "ready"; name: string; number: number | null; bundle: PreviewBundle | null };

export function FullPreview({
  projectId,
  versionId,
  path: initialPath,
}: {
  projectId: string;
  versionId: string | null;
  path: string;
}) {
  const client = useMemo(() => createStudioClient(), []);
  const [state, setState] = useState<State>({ kind: "loading" });
  const [path, setPath] = useState(initialPath);
  const [reloadKey, setReloadKey] = useState(0);

  const load = useCallback(async (): Promise<State> => {
    const project = await client.getProject(projectId);
    if (!project.ok) return { kind: "error", notice: errorNotice(project.error, "project") };
    const { head, preview } = project.data;
    const name = project.data.project.name;
    const wanted = versionId ?? head?.id ?? null;
    if (wanted === null) return { kind: "ready", name, number: null, bundle: null };
    if (head !== null && wanted === head.id && preview !== null)
      return { kind: "ready", name, number: head.number, bundle: preview };
    const version = await client.getVersion(projectId, wanted);
    if (!version.ok) return { kind: "error", notice: errorNotice(version.error, "project") };
    return {
      kind: "ready",
      name,
      number: version.data.version.number,
      bundle: version.data.preview,
    };
  }, [client, projectId, versionId]);

  useEffect(() => {
    let cancelled = false;
    void load().then((next) => {
      if (!cancelled) setState(next);
    });
    return () => {
      cancelled = true;
    };
  }, [load]);

  const refresh = useCallback(() => {
    void load().then((next) => {
      setState((current) => (next.kind === "error" && current.kind === "ready" ? current : next));
    });
  }, [load]);

  const onMessage = (message: FrameMessage) => {
    if (message.type === "navigated") setPath(message.path);
  };

  const ready = state.kind === "ready" ? state : null;
  return (
    <div className="flex h-dvh min-h-0 min-w-0 flex-col overflow-hidden bg-bg">
      <header className="flex h-13 shrink-0 items-center gap-2 border-b border-border px-2.5">
        <Link
          href={versionId === null ? studioPath(projectId) : studioPath(projectId, versionId)}
          className="btn btn-ghost btn-sm shrink-0 px-2"
        >
          <ArrowLeft aria-hidden="true" />
          <span className="max-sm:sr-only">Back to the editor</span>
        </Link>
        <span aria-hidden="true" className="hidden h-5 w-px shrink-0 bg-border sm:block" />
        {ready === null ? (
          <span className="skeleton h-4 w-40 max-w-[40%]" />
        ) : (
          <h1 className="min-w-0 truncate text-sm font-semibold text-text">{ready.name}</h1>
        )}
        {ready !== null && ready.number !== null ? (
          <span className="badge shrink-0">v{ready.number}</span>
        ) : null}
        <PreviewControls
          bundle={ready?.bundle ?? null}
          path={path}
          onPath={setPath}
          onReload={() => {
            setReloadKey((key) => key + 1);
          }}
          openHref={null}
          className="ml-auto max-w-72 flex-1 justify-end"
        />
      </header>
      <div className="flex min-h-0 flex-1 animate-fade-in flex-col">
        {state.kind === "loading" ? (
          <div aria-busy="true" className="flex flex-1 flex-col gap-4 p-8">
            <span className="sr-only">Loading the preview</span>
            <span className="skeleton h-9 w-2/3" />
            <span className="skeleton h-4 w-1/2" />
            <span className="skeleton mt-4 h-64 w-full rounded-lg" />
          </div>
        ) : state.kind === "error" ? (
          <div className="flex flex-1 items-center justify-center p-4">
            <StudioNotice
              className="w-full max-w-lg"
              role="alert"
              tone={state.notice.tone}
              title={state.notice.title}
              action={
                <Link href="/projects" className="btn btn-secondary btn-sm">
                  All projects
                </Link>
              }
            >
              {state.notice.body}
            </StudioNotice>
          </div>
        ) : (
          <PreviewFrame
            key={reloadKey}
            source={state.bundle === null ? null : { mode: "preview", bundle: state.bundle }}
            path={path}
            width="desktop"
            selectable={false}
            onMessage={onMessage}
            onBundleExpired={refresh}
            className="min-h-0 flex-1 rounded-none border-0"
          />
        )}
      </div>
    </div>
  );
}
