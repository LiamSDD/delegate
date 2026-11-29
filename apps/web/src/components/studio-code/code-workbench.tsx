"use client";

import { STUDIO_CODE_COPY } from "@delegate/studio";
import {
  ChevronDown,
  CloudUpload,
  Code,
  Database,
  Download,
  Ellipsis,
  Eye,
  HardDrive,
  History,
  ListChecks,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Plug,
  Settings,
  Share,
  Users,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { Group, Panel, Separator, usePanelRef, type PanelSize } from "react-resizable-panels";

import { Monogram } from "@/components/monogram";
import {
  CODE_API,
  codeClient,
  type CodeFailure,
  type CodeVersionFiles,
  type CodeWorkspace,
} from "@/lib/studio-code/client";
import { CODE_TEMPLATE_LABELS, codeHeadLine, codeStatus } from "@/lib/studio-code/labels";
import type { CodeThreadEntry } from "@/lib/studio-code/thread";
import { latestChecks } from "@/lib/studio-code/thread-view";
import { cn } from "@/lib/utils";
import type { CodeProjectPage } from "@/server/studio/code-project-page";

import { useNow } from "../run/primitives";
import { DeployPanel } from "../studio-hosting/deploy-panel";
import { HostButton, HostedAppNotes } from "../studio-hosting/host-panel";
import { AutoDeployNotes } from "../studio-hosting/thread-notes";
import { EmptyChat, InlineError } from "../studio/chat/messages";
import { DatabasePanel } from "../studio/database-panel";
import { EmbedPanel } from "../studio/embed-panel";
import { IntegrationsPanel } from "../studio/integrations-panel";
import { badgeClass, StudioNotice } from "../studio/notice";
import type { DeviceWidth } from "../studio/preview-pane";
import { ProjectSettingsPanel } from "../studio/project-settings-tab";
import { StoragePanel } from "../studio/storage-panel";
import { panelId, StudioTabPanel, StudioTabs, type TabItem } from "../studio/tabs";
import { UsersPanel } from "../studio/users-panel";
import {
  CHAT_DEFAULT,
  EDITOR_PANELS,
  Menu,
  MenuChoice,
  readEditorLayout,
  saveEditorLayout,
  useMediaQuery,
} from "../studio/workbench-extras";
import { CodeChecksView, CodeFilesView, CodePreviewStage, CodePreviewTools } from "./code-panels";
import { CodeComposer, CodeTurn, LiveCodeTurn } from "./code-thread";

export interface CodeWorkbenchFeatures {
  embeds: boolean;
  hosting: boolean;
  hostedApps: boolean;
  data: boolean;
  users: boolean;
  storage: boolean;
  integrations: boolean;
  settings: boolean;
}

type View =
  | "preview"
  | "files"
  | "checks"
  | "deploy"
  | "database"
  | "users"
  | "storage"
  | "integrations"
  | "embed"
  | "settings";

type Area = "chat" | "main";

type Loaded =
  | { kind: "loading" }
  | { kind: "error"; failure: CodeFailure }
  | { kind: "ready"; workspace: CodeWorkspace };

type Cached = CodeVersionFiles | "loading" | CodeFailure;

const VIEW_GROUP = "code-view";
const PRIMARY: readonly View[] = ["preview", "files", "checks"];

const VIEWS: Record<View, { label: string; icon: LucideIcon; description: string }> = {
  preview: { label: "Preview", icon: Eye, description: "The current version as it runs." },
  files: { label: "Code", icon: Code, description: "Every file of the selected version." },
  checks: {
    label: "Checks",
    icon: ListChecks,
    description: "What the sandbox ran on this version and what it reported.",
  },
  deploy: {
    label: "Deploy",
    icon: CloudUpload,
    description: "Deploy this project to your Vercel account and follow each deploy as it runs.",
  },
  database: {
    label: "Database",
    icon: Database,
    description:
      "Tables hosted by Delegate for this project. The app reaches them through the Data API with a project key.",
  },
  users: {
    label: "Users",
    icon: Users,
    description:
      "People who sign up in the app. Tables and buckets can keep each person's rows and files to themselves.",
  },
  storage: {
    label: "Storage",
    icon: HardDrive,
    description:
      "Files hosted by Delegate for this project. Public buckets give each file a link anyone can open.",
  },
  integrations: {
    label: "Integrations",
    icon: Plug,
    description:
      "Services the app calls on the server. Their keys are saved for this project's builds and deploys.",
  },
  embed: {
    label: "Embed",
    icon: Share,
    description: "Put this project on another site.",
  },
  settings: {
    label: "Settings",
    icon: Settings,
    description: "Name, instructions for every build, and deleting the project.",
  },
};

export const CODE_WORKBENCH_COPY = {
  emptyTitle: "What should we change?",
  emptyBody:
    "Describe a change and Delegate rewrites the files it touches, checks the project in the sandbox and saves a new version.",
  starters: [
    "Add an empty state with a clear first action",
    "Add tests for the main logic",
    "Make the layout work well on a phone",
  ],
  loadFailed: "This project could not load",
  changeHint: "Enter to send, Shift + Enter for a new line. Esc stops a build.",
  noHead: "There is no version to change yet.",
  stopFailed:
    "The build is still running. It could not be stopped just now; try again in a moment.",
  downloadFailed: "The download did not start",
} as const;

const SEPARATOR =
  "group/sep relative z-10 w-px shrink-0 bg-border outline-none transition-colors duration-150 data-[separator=active]:bg-accent data-[separator=focus]:bg-accent data-[separator=hover]:bg-accent/50";

function isFiles(entry: Cached | undefined): entry is CodeVersionFiles {
  return entry !== undefined && entry !== "loading" && "version" in entry;
}

function pendingEntry(runId: string, request: string): CodeThreadEntry {
  return {
    runId,
    mode: "change",
    request,
    createdAt: new Date().toISOString(),
    finished: false,
    steps: {
      plan: "waiting",
      write: "waiting",
      verify: "waiting",
      fix: "waiting",
      finalise: "waiting",
    },
    files: [],
    checks: null,
    jobs: 0,
    cpuMsCharged: 0,
    version: null,
    notes: [],
    failure: null,
    summary: null,
    serverPreview: null,
  };
}

function useCodeDownload(projectId: string) {
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const download = useCallback(
    (versionId: string) => {
      setBusy(true);
      setFailure(null);
      void fetch(CODE_API.export(projectId, versionId), { credentials: "same-origin" })
        .then(async (response) => {
          if (!response.ok) {
            const body = (await response.json().catch(() => null)) as {
              error?: { message?: string };
            } | null;
            setFailure(body?.error?.message ?? "Delegate could not prepare the download.");
            return;
          }
          const name =
            /filename="([^"]+)"/.exec(response.headers.get("content-disposition") ?? "")?.[1] ??
            "project.zip";
          const url = URL.createObjectURL(await response.blob());
          const link = document.createElement("a");
          link.href = url;
          link.download = name;
          link.click();
          window.setTimeout(() => {
            URL.revokeObjectURL(url);
          }, 1_000);
        })
        .catch(() => {
          setFailure("Delegate could not be reached. Check your connection and try again.");
        })
        .finally(() => {
          setBusy(false);
        });
    },
    [projectId],
  );
  const clear = useCallback(() => {
    setFailure(null);
  }, []);
  return { download, failure, busy, clear };
}

export function CodeWorkbench({
  page,
  features,
}: {
  page: CodeProjectPage;
  features: CodeWorkbenchFeatures;
}) {
  const projectId = page.project.id;
  const [loaded, setLoaded] = useState<Loaded>({ kind: "loading" });
  const [requested, setRequested] = useState<string | null>(null);
  const [cache, setCache] = useState<Record<string, Cached>>({});
  const [view, setView] = useState<View>("preview");
  const [area, setArea] = useState<Area>("chat");
  const [request, setRequest] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<CodeFailure | null>(null);
  const [pending, setPending] = useState<CodeThreadEntry | null>(null);
  const [stopping, setStopping] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [width, setWidth] = useState<DeviceWidth>("desktop");
  const [reloadKey, setReloadKey] = useState(0);
  const [chatCollapsed, setChatCollapsed] = useState(false);
  const [initialLayout] = useState(readEditorLayout);
  const wide = useMediaQuery("(min-width: 64rem)");
  const now = useNow(true, 30_000);
  const chatRef = usePanelRef();
  const rootRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const threadEnd = useRef<HTMLDivElement>(null);
  const files = useCodeDownload(projectId);

  const refresh = useCallback(
    () =>
      codeClient.workspace(projectId).then((result) => {
        if (result.ok) {
          setLoaded({ kind: "ready", workspace: result.data });
          setPending((current) =>
            current !== null && result.data.thread.some((entry) => entry.runId === current.runId)
              ? null
              : current,
          );
        } else
          setLoaded((current) =>
            current.kind === "ready" ? current : { kind: "error", failure: result.error },
          );
      }),
    [projectId],
  );

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const workspace = loaded.kind === "ready" ? loaded.workspace : null;
  const head = workspace?.head ?? null;
  const selectedId =
    requested !== null && workspace?.versions.some((version) => version.id === requested) === true
      ? requested
      : (head?.version.id ?? null);
  const selected =
    selectedId === null
      ? null
      : selectedId === head?.version.id
        ? head
        : (() => {
            const entry = cache[selectedId];
            return isFiles(entry) ? entry : null;
          })();
  const selectedFailure = (() => {
    const entry = selectedId === null ? undefined : cache[selectedId];
    return entry !== undefined && entry !== "loading" && !("version" in entry) ? entry : null;
  })();
  const selectedNumber =
    workspace?.versions.find((version) => version.id === selectedId)?.number ?? null;

  const chooseVersion = (versionId: string) => {
    setRequested(versionId);
    if (versionId === head?.version.id || cache[versionId] !== undefined) return;
    setCache((current) => ({ ...current, [versionId]: "loading" }));
    void codeClient.version(projectId, versionId).then((result) => {
      setCache((current) => ({ ...current, [versionId]: result.ok ? result.data : result.error }));
    });
  };

  const thread = useMemo(() => {
    const entries = workspace?.thread ?? [];
    return pending !== null && !entries.some((entry) => entry.runId === pending.runId)
      ? [...entries, pending]
      : entries;
  }, [workspace?.thread, pending]);
  const liveRunId = thread.findLast((entry) => !entry.finished)?.runId ?? null;
  const activeRunId = workspace?.project.activeRunId ?? liveRunId;

  useEffect(() => {
    threadEnd.current?.scrollIntoView({ block: "end" });
  }, [thread.length]);

  const openView = useCallback((next: View) => {
    setView(next);
    setArea("main");
  }, []);

  const onRunFinished = useCallback(() => {
    void refresh();
    setReloadKey((key) => key + 1);
  }, [refresh]);

  const send = (text: string) => {
    const trimmed = text.trim();
    if (trimmed === "" || head === null || sending) return;
    setSending(true);
    setSendError(null);
    void codeClient
      .change(projectId, { request: trimmed, parentVersionId: head.version.id })
      .then((result) => {
        setSending(false);
        if (!result.ok) {
          setSendError(result.error);
          if (result.error.code === "run_active") void refresh();
          return;
        }
        setRequest("");
        setPending(pendingEntry(result.data.runId, trimmed));
        void refresh();
      });
  };

  const stop = () => {
    if (activeRunId === null || stopping) return;
    setStopping(true);
    void fetch(CODE_API.cancel(activeRunId), { method: "POST", credentials: "same-origin" })
      .then((response) => {
        if (!response.ok) setNotice(CODE_WORKBENCH_COPY.stopFailed);
      })
      .catch(() => {
        setNotice(CODE_WORKBENCH_COPY.stopFailed);
      })
      .finally(() => {
        setStopping(false);
        void refresh();
      });
  };

  const toggleChat = () => {
    const panel = chatRef.current;
    if (panel === null) return;
    if (panel.isCollapsed()) panel.expand();
    else panel.collapse();
  };
  const onChatResize = useCallback((size: PanelSize) => {
    rootRef.current?.style.setProperty("--editor-chat", `${String(Math.round(size.inPixels))}px`);
    setChatCollapsed(size.asPercentage < 0.5);
  }, []);

  if (loaded.kind === "loading")
    return (
      <CodeWorkbenchSkeleton
        name={page.project.name}
        templateLabel={CODE_TEMPLATE_LABELS[page.project.templateId]}
      />
    );
  if (loaded.kind === "error" || workspace === null)
    return (
      <div className="flex h-dvh flex-col items-center justify-center gap-4 bg-bg px-6 text-center">
        <h1 className="font-serif text-2xl text-text">{CODE_WORKBENCH_COPY.loadFailed}</h1>
        <p className="max-w-md text-sm text-text-muted text-pretty">
          {loaded.kind === "error" ? loaded.failure.message : ""}
        </p>
        <div className="flex gap-2">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => {
              setLoaded({ kind: "loading" });
              void refresh();
            }}
          >
            Try again
          </button>
          <Link href="/projects" className="btn btn-ghost btn-sm">
            All projects
          </Link>
        </div>
      </div>
    );

  const project = workspace.project;
  const templateLabel = CODE_TEMPLATE_LABELS[project.templateId];
  const headSummary =
    head === null
      ? null
      : {
          number: head.version.number,
          status: head.version.status,
          stubs: head.version.files.filter((file) => file.source === "default").length,
        };
  const status = codeStatus(headSummary);
  const checksEntry = latestChecks(thread, selectedId);
  const running = activeRunId !== null;
  const changeReason = head === null ? CODE_WORKBENCH_COPY.noHead : workspace.quota;
  const more: View[] = [
    ...(features.hosting ? (["deploy"] as const) : []),
    ...(features.data ? (["database"] as const) : []),
    ...(features.users ? (["users"] as const) : []),
    ...(features.storage ? (["storage"] as const) : []),
    ...(features.integrations ? (["integrations"] as const) : []),
    ...(features.embeds ? (["embed"] as const) : []),
    ...(features.settings ? (["settings"] as const) : []),
  ];
  const deskViews: View[] = PRIMARY.includes(view) ? [...PRIMARY] : [...PRIMARY, view];
  const tabs: TabItem<View>[] = deskViews.map((id) => {
    const Icon = VIEWS[id].icon;
    return {
      id,
      label: VIEWS[id].label,
      icon: <Icon aria-hidden="true" />,
    };
  });
  const phoneTabs: TabItem<View | "chat">[] = [
    { id: "chat", label: "Chat", icon: <MessageSquare aria-hidden="true" /> },
    ...tabs.filter((tab) => tab.id === "preview" || (area === "main" && tab.id === view)),
  ];
  const menuViews: View[] = wide ? more : [...PRIMARY.filter((id) => id !== "preview"), ...more];

  const historyMenu =
    workspace.versions.length === 0 ? null : (
      <Menu
        label="Version history"
        triggerTitle="Version history"
        align="start"
        panelClassName="w-80 max-h-[min(26rem,70dvh)] overflow-y-auto"
        triggerClassName="btn btn-ghost btn-sm shrink-0 gap-1 px-2 text-text-muted"
        trigger={
          <>
            <History aria-hidden="true" />
            <span className="sr-only">Version history, showing</span>
            <span className="tabular">
              {selectedNumber === null ? "—" : `v${String(selectedNumber)}`}
            </span>
            <ChevronDown className="size-3.5 text-text-subtle" aria-hidden="true" />
          </>
        }
      >
        {[...workspace.versions]
          .sort((a, b) => b.number - a.number)
          .map((version) => {
            const summary = codeStatus({
              status: version.status,
              stubs: version.files.filter((file) => file.source === "default").length,
            });
            return (
              <MenuChoice
                key={version.id}
                checked={version.id === selectedId}
                detail={`${summary.label} · ${String(version.files.length)} files`}
                aside={
                  version.id === head?.version.id ? (
                    <span className="badge badge-accent">Current</span>
                  ) : null
                }
                onSelect={() => {
                  chooseVersion(version.id);
                }}
              >
                <span className="tabular">v{version.number}</span>
              </MenuChoice>
            );
          })}
      </Menu>
    );

  const moreMenu =
    menuViews.length === 0 ? null : (
      <Menu
        label="More views"
        triggerLabel="More views"
        align={wide ? "start" : "end"}
        className="shrink-0"
        panelClassName="w-72"
        triggerClassName="tab h-8 w-8 justify-center px-0 [&_svg]:size-4"
        trigger={<Ellipsis aria-hidden="true" />}
      >
        {menuViews.map((id) => {
          const Icon = VIEWS[id].icon;
          return (
            <MenuChoice
              key={id}
              checked={view === id}
              icon={<Icon aria-hidden="true" />}
              detail={VIEWS[id].description}
              onSelect={() => {
                openView(id);
              }}
            >
              {VIEWS[id].label}
            </MenuChoice>
          );
        })}
      </Menu>
    );

  const downloadButton =
    selectedId === null ? null : (
      <button
        type="button"
        onClick={() => {
          files.download(selectedId);
        }}
        aria-disabled={files.busy}
        className="btn btn-secondary btn-sm shrink-0 aria-disabled:opacity-60"
        title={`Download v${String(selectedNumber ?? "")} as a zip you can run`}
      >
        <Download aria-hidden="true" />
        <span className="hidden @3xl/bar:inline">{files.busy ? "Preparing…" : "Download"}</span>
      </button>
    );

  const hostSlot =
    features.hosting && features.hostedApps && head !== null ? (
      <div className="relative flex max-w-60 shrink items-center">
        <HostButton tier="code" projectId={projectId} />
      </div>
    ) : null;

  const identity = (
    <div className="flex min-w-0 items-center gap-2">
      <span className="min-w-0 truncate text-sm font-medium text-text">{project.name}</span>
      <span className="hidden shrink-0 text-xs text-text-subtle @lg/bar:inline">
        Code · {templateLabel}
      </span>
    </div>
  );

  const topBar = wide ? (
    <header className="relative z-30 flex h-13 shrink-0 items-center border-b border-border bg-bg">
      <h1 className="sr-only">{project.name}</h1>
      <div className="@container/bar flex h-full w-(--editor-chat) min-w-64 shrink-0 items-center gap-1 pr-1.5 pl-2.5">
        <BackToProjects />
        {identity}
        <span className="flex-1" />
        {historyMenu}
        <button
          type="button"
          onClick={toggleChat}
          aria-label={chatCollapsed ? "Show chat" : "Hide chat"}
          title={chatCollapsed ? "Show chat" : "Hide chat"}
          aria-controls={EDITOR_PANELS.chat}
          aria-expanded={!chatCollapsed}
          className="btn btn-ghost btn-sm btn-icon"
        >
          {chatCollapsed ? (
            <PanelLeftOpen aria-hidden="true" />
          ) : (
            <PanelLeftClose aria-hidden="true" />
          )}
        </button>
      </div>
      <div className="@container/bar flex h-full min-w-0 flex-1 items-center gap-2 pr-2.5 pl-2.5">
        <div className="segmented min-w-0 shrink-0">
          <StudioTabs
            group={VIEW_GROUP}
            label="Editor view"
            variant="bare"
            items={tabs}
            active={view}
            onChange={openView}
            inactiveClassName="px-2 @4xl/bar:px-3"
            inactiveLabelClassName="sr-only @4xl/bar:not-sr-only"
          />
          {moreMenu}
        </div>
        {view === "preview" ? (
          <CodePreviewTools
            width={width}
            onWidth={setWidth}
            onReload={() => {
              setReloadKey((key) => key + 1);
            }}
            canPreview={workspace.preview !== null}
          />
        ) : (
          <span className="flex-1" />
        )}
        <div className="ml-auto flex shrink items-center gap-1.5">
          <span className={cn(badgeClass(status.tone), "hidden shrink-0 @4xl/bar:inline-flex")}>
            {status.label}
          </span>
          {downloadButton}
          {hostSlot}
        </div>
      </div>
    </header>
  ) : (
    <header className="@container/bar relative z-30 flex h-13 shrink-0 items-center gap-1 border-b border-border bg-bg px-2">
      <h1 className="sr-only">{project.name}</h1>
      <BackToProjects />
      <div className="segmented shrink-0">
        <StudioTabs
          group={VIEW_GROUP}
          label="Editor view"
          variant="bare"
          items={phoneTabs}
          active={area === "chat" ? "chat" : view}
          onChange={(id) => {
            if (id === "chat") setArea("chat");
            else openView(id);
          }}
          inactiveClassName="px-2"
          inactiveLabelClassName="sr-only"
        />
      </div>
      <span className="flex-1" />
      {historyMenu}
      {downloadButton}
      {moreMenu}
    </header>
  );

  const chatSection = (
    <section
      id={wide ? undefined : panelId(VIEW_GROUP, "chat")}
      aria-label="Thread"
      inert={wide && chatCollapsed}
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-bg"
    >
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-4 pb-2">
        <p className="mb-4 flex min-w-0 flex-wrap items-center gap-2 text-xs text-text-muted">
          <span className={badgeClass(status.tone)}>{status.label}</span>
          <span className="min-w-0 text-pretty">{codeHeadLine(headSummary)}</span>
        </p>
        {thread.length === 0 ? (
          <EmptyChat
            title={CODE_WORKBENCH_COPY.emptyTitle}
            body={CODE_WORKBENCH_COPY.emptyBody}
            items={CODE_WORKBENCH_COPY.starters}
            onPick={(text) => {
              setRequest(text);
              composerRef.current?.focus();
            }}
          />
        ) : (
          <ol className="flex min-w-0 flex-col gap-7 [content-visibility:auto]">
            {thread.map((entry) =>
              entry.runId === liveRunId ? (
                <LiveCodeTurn
                  key={entry.runId}
                  entry={entry}
                  now={now}
                  onFinished={onRunFinished}
                />
              ) : (
                <CodeTurn key={entry.runId} entry={entry} now={now} onRetry={send} />
              ),
            )}
          </ol>
        )}
        {features.hosting ? (
          <AutoDeployNotes
            tier="code"
            projectId={projectId}
            refreshKey={head?.version.id ?? null}
          />
        ) : null}
        {features.hostedApps ? (
          <HostedAppNotes tier="code" projectId={projectId} refreshKey={head?.version.id ?? null} />
        ) : null}
        <div ref={threadEnd} />
      </div>
      <div className="flex flex-col gap-2 px-3 pt-1 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {sendError === null ? null : (
          <InlineError
            title={sendError.status === 429 ? "Code builds are busy" : "The change did not start"}
            tone={sendError.status === 429 ? "neutral" : "danger"}
          >
            {sendError.message}
            {sendError.retryAfterSeconds === null
              ? null
              : ` Try again in ${String(sendError.retryAfterSeconds)} s.`}
          </InlineError>
        )}
        <CodeComposer
          value={request}
          onChange={(value) => {
            setRequest(value);
            setSendError(null);
          }}
          onSubmit={() => {
            send(request);
          }}
          onStop={stop}
          running={running}
          sending={sending}
          stopping={stopping}
          reason={changeReason}
          hint={`${CODE_WORKBENCH_COPY.changeHint} ${STUDIO_CODE_COPY.label}.`}
          inputRef={composerRef}
        />
      </div>
    </section>
  );

  const panel = (id: View): ReactNode => {
    switch (id) {
      case "checks":
        return <CodeChecksView entry={checksEntry} usage={workspace.usage} />;
      case "deploy":
        return <DeployPanel tier="code" projectId={projectId} hostedApps={features.hostedApps} />;
      case "database":
        return <DatabasePanel projectId={projectId} />;
      case "users":
        return <UsersPanel projectId={projectId} />;
      case "storage":
        return <StoragePanel projectId={projectId} />;
      case "integrations":
        return <IntegrationsPanel projectId={projectId} />;
      case "embed":
        return (
          <EmbedPanel
            projectId={projectId}
            versionId={
              workspace.preview?.versionId ??
              (page.embed.kind === "deployment" ? (head?.version.id ?? null) : null)
            }
            kind={page.embed.kind}
          />
        );
      case "settings":
        return <ProjectSettingsPanel projectId={projectId} />;
      default:
        return null;
    }
  };

  const mainFrame = (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-border bg-bg shadow-xs">
      <StudioTabPanel
        group={VIEW_GROUP}
        id="preview"
        active={view === "preview"}
        keepMounted
        label="Preview"
        className="flex min-h-0 flex-1 flex-col"
      >
        <CodePreviewStage
          workspace={workspace}
          latest={thread.at(-1) ?? null}
          selectedNumber={selectedNumber}
          width={width}
          reloadKey={reloadKey}
          building={running}
          onDownload={() => {
            if (head !== null) files.download(head.version.id);
          }}
        />
      </StudioTabPanel>
      <StudioTabPanel
        group={VIEW_GROUP}
        id="files"
        active={view === "files"}
        label="Code"
        className="flex min-h-0 flex-1 flex-col"
      >
        <CodeFilesView
          key={selectedId ?? "none"}
          files={selected?.files ?? null}
          loading={selected === null && selectedFailure === null && selectedId !== null}
          error={selectedFailure?.message ?? null}
        />
      </StudioTabPanel>
      {(["checks", ...more] as const).map((id) => (
        <StudioTabPanel
          key={id}
          group={VIEW_GROUP}
          id={id}
          active={view === id}
          label={VIEWS[id].label}
          className="@container/frame relative min-h-0 flex-1 overflow-y-auto overscroll-contain"
        >
          <div className="@container mx-auto flex w-full max-w-4xl min-w-0 flex-col gap-6 px-4 pt-5 pb-10 @xl/frame:px-6 @xl/frame:pt-7">
            <header className="flex min-w-0 flex-col gap-1">
              <h2 className="title-section">{VIEWS[id].label}</h2>
              <p className="text-sm text-text-muted text-pretty">{VIEWS[id].description}</p>
            </header>
            {panel(id)}
          </div>
        </StudioTabPanel>
      ))}
    </div>
  );

  const toast =
    notice === null && files.failure === null ? null : (
      <div className="pointer-events-none absolute inset-x-0 top-15 z-40 flex justify-center px-4">
        <StudioNotice
          role="alert"
          compact
          className="pointer-events-auto w-full max-w-md animate-pop-in shadow-lg"
          tone="warning"
          title={notice === null ? CODE_WORKBENCH_COPY.downloadFailed : "Still running"}
          action={
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                setNotice(null);
                files.clear();
              }}
            >
              Dismiss
            </button>
          }
        >
          {notice ?? files.failure}
        </StudioNotice>
      </div>
    );

  return (
    <div
      ref={rootRef}
      className="relative flex h-dvh min-h-0 min-w-0 flex-col overflow-hidden bg-bg"
      style={
        {
          "--editor-chat": `${String(initialLayout?.[EDITOR_PANELS.chat] ?? CHAT_DEFAULT)}%`,
        } as CSSProperties
      }
    >
      {topBar}
      {toast}
      {wide ? (
        <Group
          id="delegate-editor"
          orientation="horizontal"
          className="min-h-0 flex-1"
          {...(initialLayout === undefined ? {} : { defaultLayout: initialLayout })}
          onLayoutChanged={(layout, meta) => {
            saveEditorLayout(meta.requestedLayout ?? layout);
          }}
        >
          <Panel
            id={EDITOR_PANELS.chat}
            panelRef={chatRef}
            collapsible
            collapsedSize={0}
            minSize={300}
            maxSize="55%"
            defaultSize={`${String(CHAT_DEFAULT)}%`}
            onResize={onChatResize}
            className="flex min-h-0 min-w-0 flex-col bg-bg"
            style={{ overflow: "hidden" }}
          >
            {chatSection}
          </Panel>
          <Separator
            id="delegate-editor-separator"
            aria-label="Resize the chat"
            className={SEPARATOR}
          />
          <Panel
            id={EDITOR_PANELS.main}
            minSize={560}
            className="flex min-h-0 min-w-0 flex-col bg-canvas p-2"
            style={{ overflow: "hidden" }}
          >
            {mainFrame}
          </Panel>
        </Group>
      ) : (
        <div className="relative flex min-h-0 flex-1 flex-col">
          <div hidden={area !== "chat"} className="flex min-h-0 flex-1 animate-fade-in flex-col">
            {chatSection}
          </div>
          <div
            hidden={area !== "main"}
            className="flex min-h-0 flex-1 animate-fade-in flex-col bg-canvas p-2"
          >
            {view === "preview" && workspace.preview !== null ? (
              <div className="flex min-w-0 shrink-0 items-center gap-1.5 pb-2">
                <CodePreviewTools
                  width={width}
                  onWidth={setWidth}
                  onReload={() => {
                    setReloadKey((key) => key + 1);
                  }}
                  canPreview
                />
              </div>
            ) : null}
            {mainFrame}
          </div>
        </div>
      )}
    </div>
  );
}

function BackToProjects() {
  return (
    <Link
      href="/projects"
      aria-label="Back to projects"
      title="Back to projects"
      className="btn btn-ghost btn-sm btn-icon shrink-0 text-text"
    >
      <Monogram className="size-5" />
    </Link>
  );
}

export function CodeWorkbenchSkeleton({
  name,
  templateLabel,
}: {
  name: string;
  templateLabel: string;
}) {
  return (
    <div
      aria-busy="true"
      aria-label="Loading the project"
      className="flex h-dvh min-h-0 min-w-0 flex-col overflow-hidden bg-bg"
    >
      <div className="flex h-13 shrink-0 items-center gap-2 border-b border-border px-2.5">
        <BackToProjects />
        <h1 className="min-w-0 truncate text-sm font-medium text-text">{name}</h1>
        <span className="hidden shrink-0 text-xs text-text-subtle sm:inline">
          Code · {templateLabel}
        </span>
        <span className="skeleton ml-auto h-8 w-28 shrink-0 rounded-md" />
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="hidden w-[32%] min-w-75 shrink-0 flex-col gap-7 border-r border-border px-5 pt-5 lg:flex">
          {[0, 1].map((row) => (
            <div key={row} className="flex flex-col gap-2.5">
              <span className="skeleton ml-auto h-9 w-2/3 rounded-2xl rounded-br-md" />
              <span className="skeleton h-24 rounded-xl" />
            </div>
          ))}
        </div>
        <div className="flex min-h-0 min-w-0 flex-1 bg-canvas p-2">
          <div className="flex flex-1 flex-col gap-4 overflow-hidden rounded-xl border border-border bg-bg p-8">
            <span className="skeleton h-3 w-24" />
            <span className="skeleton h-9 w-2/3" />
            <span className="skeleton mt-4 h-64 w-full rounded-lg" />
          </div>
        </div>
      </div>
    </div>
  );
}
