"use client";

import {
  studioPath,
  type CreateChangeRequest,
  type FrameMessage,
  type KitCatalogue,
  type ProjectSpec,
  type ProjectView,
  type VersionView,
} from "@delegate/studio";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";

import { createStudioClient, type StudioResult } from "@/lib/studio/api-client";
import { createDraft, draftOps, draftReducer, draftRequest, isDirty } from "@/lib/studio/draft";
import { archetypeLabel, expiryLabel } from "@/lib/studio/labels";
import { errorNotice, WORKBENCH_COPY, type Notice } from "@/lib/studio/notices";
import {
  changeGate,
  honestStates,
  selectedVersionId,
  threadEntries,
  versionAllowance,
} from "@/lib/studio/workbench-model";
import { STUDIO_SETTINGS } from "@/flags";
import { cn } from "@/lib/utils";

import { useNow } from "../run/primitives";
import { AiPanel } from "../studio-ai/ai-panel";
import { DeployPanel } from "../studio-hosting/deploy-panel";
import { HostButton, HostedAppNotes } from "../studio-hosting/host-panel";
import { AutoDeployNotes } from "../studio-hosting/thread-notes";
import { ShipPanel } from "../studio-ship/ship-panel";
import { CompareView } from "./compare-view";
import { DataTab } from "./data-tab";
import { DraftBar, EditPanel } from "./edit-panel";
import { ChecksTab, FilesTab, TraceTab, type Highlight } from "./inspect-tabs";
import { IntegrationsPanel } from "./integrations-panel";
import { LiveBuildPanel } from "./live-build-panel";
import { StudioNotice } from "./notice";
import { PreviewPane, type DeviceWidth } from "./preview-pane";
import { ProjectSettingsPanel } from "./project-settings-tab";
import { ChatTurns, PlanCard } from "./prompt-modes";
import { StoragePanel } from "./storage-panel";
import { StudioTabPanel, StudioTabs, type TabItem } from "./tabs";
import { useAttachments } from "./attachments";
import { ChangeComposer, ThreadPanel, type BlockScope } from "./thread-panel";
import { UsersPanel } from "./users-panel";
import { VersionStates } from "./version-states";
import { useWorkbenchExtras } from "./workbench-extras";

export interface WorkbenchFeatures {
  ai: boolean;
  sharing: boolean;
  pullRequests: boolean;
  embeds?: boolean;
  publicLinks?: boolean;
  hosting?: boolean;
  projectData?: boolean;
  integrations?: boolean;
  appUsers?: boolean;
  appStorage?: boolean;
  hostedApps?: boolean;
}

type RightTab =
  | "checks"
  | "ai"
  | "ship"
  | "deploy"
  | "files"
  | "data"
  | "users"
  | "storage"
  | "integrations"
  | "trace"
  | "settings";
type Area = "thread" | "preview" | "panel";
type Loaded =
  { kind: "loading" } | { kind: "error"; notice: Notice } | { kind: "ready"; view: ProjectView };
type Cached = VersionView | "loading" | Notice;

const POLL_MS = 4_000;

const AREAS: readonly TabItem<Area>[] = [
  { id: "thread", label: "Thread" },
  { id: "preview", label: "Preview" },
  { id: "panel", label: "Inspect" },
];

function isView(entry: Cached | undefined): entry is VersionView {
  return entry !== undefined && entry !== "loading" && "version" in entry;
}

export function Workbench({
  projectId,
  initialVersionId,
  catalogue,
  features,
}: {
  projectId: string;
  initialVersionId: string | null;
  catalogue: KitCatalogue | null;
  features: WorkbenchFeatures;
}) {
  const client = useMemo(() => createStudioClient(), []);
  const router = useRouter();
  const now = useNow(true, 30_000);
  const [loaded, setLoaded] = useState<Loaded>({ kind: "loading" });
  const [cache, setCache] = useState<Record<string, Cached>>({});
  const [requested, setRequested] = useState<string | null>(initialVersionId);
  const [path, setPath] = useState("/");
  const [width, setWidth] = useState<DeviceWidth>("desktop");
  const [selectMode, setSelectMode] = useState(false);
  const [editing, setEditing] = useState(false);
  const [highlight, setHighlight] = useState<Highlight | null>(null);
  const [scope, setScope] = useState<BlockScope | null>(null);
  const [rightTab, setRightTab] = useState<RightTab>("checks");
  const [area, setArea] = useState<Area>("preview");
  const [comparing, setComparing] = useState<{ from: string; to: string } | null>(null);
  const [request, setRequest] = useState("");
  const [sending, setSending] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<Notice | null>(null);
  const [branching, setBranching] = useState(false);
  const [restoring, setRestoring] = useState<string | null>(null);
  const [runFailure, setRunFailure] = useState<string | null>(null);
  const [lastChange, setLastChange] = useState<Omit<CreateChangeRequest, "parentVersionId"> | null>(
    null,
  );
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const files = useAttachments(client);
  const extras = useWorkbenchExtras(projectId);
  const [approving, setApproving] = useState(false);

  const view = loaded.kind === "ready" ? loaded.view : null;
  const head = view?.head ?? null;
  const selectedId = view === null ? null : selectedVersionId(view, requested);
  const selectedEntry = selectedId === null ? undefined : cache[selectedId];
  const selectedView = isView(selectedEntry) ? selectedEntry : null;
  const headEntry = head === null ? undefined : cache[head.id];
  const headView = isView(headEntry) ? headEntry : null;
  const parentId = selectedView?.version.parentVersionId ?? null;
  const parentCached = parentId === null ? undefined : cache[parentId];
  const parentEntry = parentId === null ? "none" : isView(parentCached) ? parentCached : null;

  const [draft, dispatch] = useReducer(draftReducer, null, () =>
    createDraft("", emptyPlaceholder()),
  );

  const apply = useCallback((result: StudioResult<ProjectView>) => {
    if (result.ok) {
      setLoaded({ kind: "ready", view: result.data });
      return;
    }
    setLoaded((current) =>
      current.kind === "ready"
        ? current
        : { kind: "error", notice: errorNotice(result.error, "project") },
    );
  }, []);

  const refresh = useCallback(async () => {
    apply(await client.getProject(projectId));
  }, [apply, client, projectId]);

  useEffect(() => {
    let cancelled = false;
    void client.getProject(projectId).then((result) => {
      if (!cancelled) apply(result);
    });
    return () => {
      cancelled = true;
    };
  }, [apply, client, projectId]);

  const activeRunId = view?.activeRun?.runId ?? null;
  useEffect(() => {
    if (activeRunId === null) return;
    const timer = setInterval(() => {
      void refresh();
    }, POLL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [activeRunId, refresh]);

  const known = useRef(new Set<string>());
  const inflight = useRef(new Set<string>());
  const ensure = useCallback(
    (versionId: string, force = false) => {
      if (inflight.current.has(versionId)) return;
      if (!force && known.current.has(versionId)) return;
      known.current.add(versionId);
      inflight.current.add(versionId);
      setCache((current) => {
        const entry = current[versionId];
        return { ...current, [versionId]: isView(entry) ? entry : "loading" };
      });
      void client.getVersion(projectId, versionId).then((result) => {
        inflight.current.delete(versionId);
        setCache((latest) => ({
          ...latest,
          [versionId]: result.ok ? result.data : errorNotice(result.error, "project"),
        }));
      });
    },
    [client, projectId],
  );

  useEffect(() => {
    if (selectedId !== null) ensure(selectedId);
    if (head !== null) ensure(head.id);
  }, [selectedId, head, ensure]);

  useEffect(() => {
    if (rightTab === "files" && parentId !== null) ensure(parentId);
  }, [rightTab, parentId, ensure]);

  useEffect(() => {
    if (selectedView === null) return;
    const wait = Date.parse(selectedView.preview.expiresAt) - Date.now() - 30_000;
    const timer = setTimeout(
      () => {
        ensure(selectedView.version.id, true);
      },
      Math.max(5_000, wait),
    );
    return () => {
      clearTimeout(timer);
    };
  }, [selectedView, ensure]);

  useEffect(() => {
    if (headView === null) return;
    if (draft.versionId === headView.version.id) return;
    if (isDirty(draft)) return;
    dispatch({ type: "reset", versionId: headView.version.id, spec: headView.spec });
  }, [headView, draft]);

  const dirty = draftOps(draft).length > 0;
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
    };
  }, [dirty]);

  const selectVersion = (versionId: string) => {
    setRequested(versionId === head?.id ? null : versionId);
    setHighlight(null);
    const url = versionId === head?.id ? studioPath(projectId) : studioPath(projectId, versionId);
    window.history.replaceState(window.history.state, "", url);
    setArea("preview");
  };

  const startChange = async (
    change: Omit<CreateChangeRequest, "parentVersionId">,
  ): Promise<boolean> => {
    if (head === null) return false;
    setActionNotice(null);
    setRunFailure(null);
    const result = await client.createChange(projectId, { parentVersionId: head.id, ...change });
    if (!result.ok) {
      setActionNotice(errorNotice(result.error, "change"));
      return false;
    }
    setLastChange(change);
    setRequested(null);
    await refresh();
    return true;
  };

  const sendRequest = () => {
    const text = request.trim();
    if (text === "") return;
    if (extras.mode === "chat") {
      extras.chat.ask(text, selectedId ?? undefined);
      setRequest("");
      return;
    }
    if (extras.mode === "plan") {
      extras.plan.draft(text);
      setRequest("");
      return;
    }
    setSending(true);
    void startChange({
      request: text,
      ...(scope === null ? {} : { target: { pageId: scope.pageId, blockId: scope.blockId } }),
      ...(files.refs.length === 0 ? {} : { attachments: files.refs }),
    }).then((ok) => {
      setSending(false);
      if (!ok) return;
      files.clear();
      setRequest("");
      setScope(null);
      setSelectMode(false);
    });
  };

  const save = useCallback(() => {
    const body = draftRequest(draft);
    if (body === null) return;
    setSaving(true);
    setSaveError(null);
    void client.createChange(projectId, body).then((result) => {
      setSaving(false);
      if (!result.ok) {
        if (result.error.code === "unchanged") {
          dispatch({ type: "discard" });
          setEditing(false);
        }
        setSaveError(errorNotice(result.error, "change").body);
        return;
      }
      setLastChange(null);
      setEditing(false);
      setRequested(null);
      void refresh();
    });
  }, [client, draft, projectId, refresh]);

  const toggleEditing = (on: boolean) => {
    if (!on && dirty) {
      save();
      return;
    }
    setEditing(on);
    if (on) setArea("thread");
  };

  const restore = (versionId: string) => {
    setRestoring(versionId);
    void startChange({ restoreVersionId: versionId }).then(() => {
      setRestoring(null);
    });
  };

  const branch = () => {
    const from = selectedId ?? head?.id;
    if (from === undefined) return;
    setBranching(true);
    setActionNotice(null);
    void client.branchProject(projectId, from).then((result) => {
      if (result.ok) {
        router.push(studioPath(result.data.projectId));
        return;
      }
      setBranching(false);
      setActionNotice(errorNotice(result.error, "branch"));
    });
  };

  const onFrameMessage = (message: FrameMessage) => {
    if (message.type === "navigated") setPath(message.path);
    if (message.type === "selected" && selectMode) {
      const page = selectedView?.spec.pages.find((candidate) => candidate.id === message.pageId);
      setScope({
        pageId: message.pageId,
        blockId: message.blockId,
        pageTitle: page?.title ?? message.pageId,
      });
      setArea("thread");
      requestAnimationFrame(() => composerRef.current?.focus());
    }
  };

  const onHighlight = (target: Highlight) => {
    setHighlight(target);
    const page = selectedView?.preview.pages.find(
      (candidate) => candidate.pageId === target.pageId,
    );
    if (page !== undefined) setPath(page.path);
    setArea("preview");
  };

  const onCommitted = useCallback(() => {
    setRequested(null);
    void refresh();
  }, [refresh]);

  const onSettled = useCallback(
    (outcome: "completed" | "failed", error: string | null) => {
      if (outcome === "failed") setRunFailure(error ?? WORKBENCH_COPY.runFailed);
      void refresh();
    },
    [refresh],
  );

  if (loaded.kind === "loading") return <WorkbenchSkeleton />;
  if (loaded.kind === "error" || view === null)
    return (
      <div className="page py-8 sm:py-10">
        <StudioNotice
          className="mx-auto w-full max-w-2xl"
          role="alert"
          tone={loaded.kind === "error" ? loaded.notice.tone : "danger"}
          title={loaded.kind === "error" ? loaded.notice.title : "Not found"}
          action={
            <>
              {loaded.kind === "error" && loaded.notice.retryable ? (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    setLoaded({ kind: "loading" });
                    void refresh();
                  }}
                >
                  Try again
                </button>
              ) : null}
              <Link href="/studio" className="btn btn-ghost btn-sm">
                All projects
              </Link>
            </>
          }
        >
          {loaded.kind === "error" ? loaded.notice.body : WORKBENCH_COPY.notFound}
        </StudioNotice>
      </div>
    );

  const gate = changeGate(view, now);
  const allowance = versionAllowance(view);
  const entries = threadEntries(view);
  const filesUsed = new Map((view.filesUsed ?? []).map((run) => [run.runId, run.files] as const));
  const expiry = expiryLabel(view.project.expiresAt, now);
  const states = honestStates(view, selectedView, now);
  const editDisabled = gate.allowed ? null : (gate.reason ?? WORKBENCH_COPY.editsDisabledRun);
  const pendingDatasets = draft.working.datasets.filter(
    (dataset) => !draft.base.datasets.some((existing) => existing.id === dataset.id),
  );
  const previewBundle = selectedView?.preview ?? (selectedId === head?.id ? view.preview : null);
  const selectedNumber = view.versions.find((version) => version.id === selectedId)?.number ?? null;

  const openChecks = selectedView?.version.checks?.failed ?? 0;
  const rightTabs: TabItem<RightTab>[] = [
    {
      id: "checks",
      label: "Checks",
      ...(openChecks > 0
        ? { badge: <span className="badge badge-warning">{openChecks}</span> }
        : {}),
    },
    { id: "ai", label: "AI" },
    { id: "ship", label: "Ship" },
    ...(features.hosting === true ? [{ id: "deploy" as const, label: "Deploy" }] : []),
    { id: "files", label: "Files" },
    { id: "data", label: "Data" },
    ...(features.appUsers === true
      ? [{ id: "users", label: "Users" } satisfies TabItem<RightTab>]
      : []),
    ...(features.appStorage === true
      ? [{ id: "storage", label: "Storage" } satisfies TabItem<RightTab>]
      : []),
    ...(features.integrations === true
      ? [{ id: "integrations", label: "Integrations" } satisfies TabItem<RightTab>]
      : []),
    { id: "trace", label: "Trace" },
    ...(STUDIO_SETTINGS.projectSettings ? [{ id: "settings" as const, label: "Settings" }] : []),
  ];

  const draftBar = (
    <DraftBar
      draft={draft}
      saving={saving}
      error={saveError}
      onSave={save}
      onDiscard={() => {
        dispatch({ type: "discard" });
        setSaveError(null);
      }}
    />
  );

  const live =
    activeRunId === null ? null : (
      <LiveBuildPanel
        key={activeRunId}
        runId={activeRunId}
        base={headView?.spec ?? null}
        onCommitted={onCommitted}
        onSettled={onSettled}
      />
    );

  const failure =
    runFailure === null ? null : (
      <StudioNotice
        role="alert"
        tone="danger"
        title="The build stopped"
        action={
          <>
            {lastChange === null ? null : (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={!gate.allowed}
                onClick={() => {
                  void startChange(lastChange);
                }}
              >
                Retry
              </button>
            )}
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setRunFailure(null);
              }}
            >
              Dismiss
            </button>
          </>
        }
      >
        {runFailure} {WORKBENCH_COPY.runFailed}
      </StudioNotice>
    );

  return (
    <div className="flex flex-col lg:h-[calc(100dvh-3.5rem-1px)]">
      <header className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-2 border-b border-border px-3 py-2 sm:gap-x-3 sm:px-4">
        <Link
          href="/studio"
          className="btn btn-ghost btn-sm w-8 shrink-0 px-0"
          aria-label="All Studio projects"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
        </Link>
        <div className="flex min-w-0 flex-1 basis-48 flex-col">
          <h1 className="truncate font-serif text-lg tracking-heading">{view.project.name}</h1>
          <p className="flex min-w-0 items-center gap-1.5 truncate text-xs text-text-subtle">
            <span className="truncate">{archetypeLabel(view.project.archetype)}</span>
            <span aria-hidden="true">·</span>
            <span className="shrink-0 tabular">
              {head === null ? "no version yet" : `v${String(head.number)}`}
            </span>
            <span aria-hidden="true">·</span>
            <span className="truncate tabular">
              {allowance.left} of {allowance.limit} versions left
            </span>
          </p>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {expiry === null ? null : (
            <button
              type="button"
              onClick={() => {
                setRightTab("ship");
                setArea("panel");
              }}
              className="btn btn-ghost btn-sm px-2"
              title="Projects expire; download to keep yours"
            >
              <span className={cn("badge", expiry.urgent ? "badge-warning" : "")}>
                {expiry.text}
              </span>
              <span className="hidden sm:inline">Download to keep it</span>
            </button>
          )}
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={branch}
            disabled={branching || head === null}
          >
            {branching ? "Branching…" : "Branch"}
          </button>
          {features.hostedApps === true && head !== null ? (
            <HostButton tier="kit" projectId={projectId} />
          ) : null}
        </div>
      </header>

      <div className="border-b border-border px-3 py-1.5 lg:hidden">
        <StudioTabs
          group="studio-area"
          label="Workbench area"
          items={AREAS}
          active={area}
          onChange={setArea}
        />
      </div>

      {actionNotice === null ? null : (
        <div className="px-3 pt-3 sm:px-4">
          <StudioNotice
            role="alert"
            tone={actionNotice.tone}
            title={actionNotice.title}
            action={
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setActionNotice(null);
                }}
              >
                Dismiss
              </button>
            }
          >
            {actionNotice.body}
            {actionNotice.retryAfterSeconds === null
              ? null
              : ` Try again in ${String(actionNotice.retryAfterSeconds)} s.`}
          </StudioNotice>
        </div>
      )}

      <div className="grid min-h-0 min-w-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(17rem,20rem)_minmax(0,1fr)_minmax(20rem,24rem)] lg:gap-2 lg:p-2 lg:pl-0">
        <section
          aria-label={editing ? "Direct edits" : "Thread"}
          className={cn(
            "min-h-[60dvh] min-w-0 lg:min-h-0",
            area === "thread" ? "block" : "hidden lg:block",
          )}
        >
          {editing && headView !== null ? (
            <div className="h-full overflow-y-auto">
              <div className="sticky top-0 z-10 bg-bg lg:hidden">{draftBar}</div>
              <EditPanel
                draft={draft}
                dispatch={dispatch}
                catalogue={catalogue}
                pageId={headView.preview.pages.find((page) => page.path === path)?.pageId ?? null}
                disabled={!gate.allowed || saving}
              />
            </div>
          ) : (
            <ThreadPanel
              entries={entries}
              selectedId={selectedId}
              now={now}
              onSelect={selectVersion}
              onCompare={(versionId) => {
                const version = view.versions.find((candidate) => candidate.id === versionId);
                const from = version?.parentVersionId ?? null;
                if (from === null) return;
                ensure(from);
                ensure(versionId);
                setComparing({ from, to: versionId });
                setArea("preview");
              }}
              onRestore={restore}
              restoring={restoring}
              canRestore={gate.allowed}
              filesUsed={filesUsed}
              bookmarks={extras.bookmarks.bookmarks}
              {...(STUDIO_SETTINGS.bookmarks ? { onBookmark: extras.bookmarks.onBookmark } : {})}
              live={
                <>
                  {live}
                  {failure}
                  {features.hosting === true ? (
                    <AutoDeployNotes
                      tier="kit"
                      projectId={projectId}
                      refreshKey={head?.id ?? null}
                    />
                  ) : null}
                  {features.hostedApps === true ? (
                    <HostedAppNotes
                      tier="kit"
                      projectId={projectId}
                      refreshKey={head?.id ?? null}
                    />
                  ) : null}
                  <ChatTurns entries={extras.chat.entries} />
                  <PlanCard
                    state={extras.plan.state}
                    onEdit={extras.plan.edit}
                    onDiscard={extras.plan.discard}
                    onRetry={extras.plan.draft}
                    approving={approving}
                    approveDisabled={gate.allowed ? null : gate.reason}
                    approveLabel="Approve and build"
                    onApprove={(plan, text) => {
                      setApproving(true);
                      void startChange({ request: text, plan }).then((ok) => {
                        setApproving(false);
                        if (!ok) return;
                        extras.plan.discard();
                        extras.setMode("build");
                      });
                    }}
                  />
                </>
              }
            >
              <ChangeComposer
                value={request}
                onChange={setRequest}
                onSubmit={sendRequest}
                scope={scope}
                onClearScope={() => {
                  setScope(null);
                }}
                gate={gate}
                allowance={allowance}
                sending={sending}
                onBranch={branch}
                branching={branching}
                inputRef={composerRef}
                attachments={files}
                mode={extras.mode}
                {...(STUDIO_SETTINGS.modes ? { onMode: extras.setMode } : {})}
                skills={extras.skills}
              />
            </ThreadPanel>
          )}
        </section>

        <section
          aria-label="Preview"
          className={cn(
            "m-2 min-h-[70dvh] min-w-0 overflow-hidden rounded-lg border border-border bg-surface lg:m-0 lg:min-h-0",
            area === "preview" ? "block" : "hidden lg:block",
          )}
        >
          {comparing === null ? (
            <PreviewPane
              bundle={previewBundle}
              versionNumber={selectedNumber}
              path={path}
              onPath={setPath}
              width={width}
              onWidth={setWidth}
              selectMode={selectMode}
              onSelectMode={setSelectMode}
              editing={editing}
              onEditing={toggleEditing}
              editDisabled={editDisabled}
              canCompare={view.versions.length > 1}
              onCompare={() => {
                const to = selectedId ?? head?.id;
                const version = view.versions.find((candidate) => candidate.id === to);
                const from =
                  version?.parentVersionId ??
                  view.versions.find((candidate) => candidate.id !== to)?.id;
                if (to === undefined || from === undefined) return;
                ensure(from);
                ensure(to);
                setComparing({ from, to });
              }}
              highlight={highlight}
              onMessage={onFrameMessage}
              draftBar={editing || dirty ? draftBar : null}
              notices={<VersionStates states={states} versionNumber={selectedNumber} />}
            />
          ) : (
            <CompareView
              client={client}
              versions={view.versions}
              initial={comparing}
              width={width}
              ensure={ensure}
              load={(versionId) => {
                const entry = cache[versionId];
                return isView(entry) ? entry : null;
              }}
              onClose={() => {
                setComparing(null);
              }}
            />
          )}
        </section>

        <section
          aria-label="Inspect"
          className={cn(
            "min-h-[60dvh] min-w-0 bg-surface lg:min-h-0 lg:overflow-hidden lg:rounded-lg lg:border lg:border-border",
            area === "panel" ? "flex" : "hidden lg:flex",
            "flex-col",
          )}
        >
          <div className="border-b border-border px-2 py-1.5">
            <StudioTabs
              group="studio-inspect"
              label="Inspect this version"
              size="sm"
              items={rightTabs}
              active={rightTab}
              onChange={setRightTab}
            />
          </div>
          <div className="min-h-0 min-w-0 flex-1 overflow-y-auto p-4">
            {rightTabs.map(({ id: tab }) => (
              <StudioTabPanel key={tab} group="studio-inspect" id={tab} active={rightTab === tab}>
                {tab === "checks" ? (
                  <ChecksTab
                    version={selectedView}
                    highlight={highlight}
                    onHighlight={onHighlight}
                  />
                ) : tab === "ai" ? (
                  <AiPanel project={view} version={selectedView} enabled={features.ai} />
                ) : tab === "ship" ? (
                  <div className="flex flex-col gap-4">
                    {features.hostedApps === true ? (
                      <HostButton tier="kit" projectId={projectId} />
                    ) : null}
                    <ShipPanel
                      project={view}
                      version={selectedView}
                      sharing={features.sharing}
                      pullRequests={features.pullRequests}
                      embeds={features.embeds === true}
                      publicLinks={features.publicLinks === true}
                    />
                  </div>
                ) : tab === "deploy" ? (
                  <DeployPanel
                    tier="kit"
                    projectId={projectId}
                    hostedApps={features.hostedApps === true}
                  />
                ) : tab === "files" ? (
                  <FilesTab version={selectedView} parent={parentEntry} />
                ) : tab === "data" ? (
                  <DataTab
                    client={client}
                    projectId={projectId}
                    version={headView}
                    gate={gate}
                    pending={pendingDatasets}
                    onBind={(dataset) => {
                      dispatch({ type: "set_dataset", dataset });
                      setEditing(true);
                    }}
                    database={features.projectData === true}
                  />
                ) : tab === "settings" ? (
                  <ProjectSettingsPanel
                    projectId={projectId}
                    kit={{
                      rename: async (name) => {
                        if (head === null) return "There is no version to rename yet.";
                        const result = await client.createChange(projectId, {
                          parentVersionId: head.id,
                          ops: [{ op: "set_meta", name }],
                        });
                        if (!result.ok) return errorNotice(result.error, "change").body;
                        setRequested(null);
                        void refresh();
                        return null;
                      },
                      duplicate: branch,
                      duplicating: branching,
                      canChange: gate.allowed ? null : gate.reason,
                    }}
                  />
                ) : tab === "users" ? (
                  <UsersPanel projectId={projectId} />
                ) : tab === "storage" ? (
                  <StoragePanel projectId={projectId} />
                ) : tab === "integrations" ? (
                  <IntegrationsPanel projectId={projectId} />
                ) : (
                  <TraceTab version={selectedView} activeRunId={activeRunId} />
                )}
              </StudioTabPanel>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

function emptyPlaceholder(): ProjectSpec {
  return {
    schemaVersion: 1,
    projectId: "00000000-0000-4000-8000-000000000000",
    kitVersion: "0.0.0",
    name: "Loading",
    archetype: "landing",
    language: "en",
    theme: { themeId: "base" },
    pages: [],
    collections: [],
    datasets: [],
    assistant: { enabled: false },
    aiFeatures: [],
    requirements: [],
    unsupported: [],
  };
}

function WorkbenchSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading the project"
      className="flex flex-col lg:h-[calc(100dvh-3.5rem-1px)]"
    >
      <div className="flex items-center gap-3 border-b border-border px-3 py-2 sm:px-4">
        <span className="skeleton size-8 shrink-0" />
        <span className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span className="skeleton h-5 w-48 max-w-full" />
          <span className="skeleton h-3 w-32 max-w-full" />
        </span>
        <span className="skeleton h-8 w-20 shrink-0" />
      </div>
      <div className="grid flex-1 grid-cols-1 lg:grid-cols-[minmax(17rem,20rem)_minmax(0,1fr)_minmax(20rem,24rem)] lg:gap-2 lg:p-2 lg:pl-0">
        <div className="hidden flex-col gap-3 p-3 lg:flex">
          {[0, 1].map((row) => (
            <span key={row} className="skeleton h-28 rounded-lg" />
          ))}
        </div>
        <div className="m-2 flex min-h-[60dvh] flex-col overflow-hidden rounded-lg border border-border bg-surface lg:m-0 lg:min-h-0">
          <div className="flex items-center gap-2 border-b border-border px-3 py-2">
            <span className="skeleton h-8 w-40" />
            <span className="skeleton ml-auto h-8 w-24" />
          </div>
          <div className="flex-1 p-3">
            <span className="skeleton block h-full min-h-96 rounded-lg" />
          </div>
        </div>
        <div className="hidden flex-col overflow-hidden rounded-lg border border-border bg-surface lg:flex">
          <div className="flex gap-1 border-b border-border px-2 py-1.5">
            {[0, 1, 2, 3].map((tab) => (
              <span key={tab} className="skeleton h-7 w-14" />
            ))}
          </div>
          <div className="flex flex-col gap-3 p-4">
            <span className="skeleton h-4 w-24" />
            <span className="skeleton h-20 rounded-lg" />
            <span className="skeleton h-20 rounded-lg" />
          </div>
        </div>
      </div>
    </div>
  );
}
