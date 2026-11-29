"use client";

import {
  studioPath,
  type BrowserProbe,
  type CreateChangeRequest,
  type DraftPreview,
  type FrameMessage,
  type KitCatalogue,
  type ProjectSpec,
  type ProjectView,
  type VerificationReport,
  type VersionView,
} from "@delegate/studio";
import {
  Bot,
  ChevronDown,
  CloudUpload,
  Code,
  Database,
  Download,
  Ellipsis,
  Eye,
  GitBranch,
  History,
  ListChecks,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Settings,
  Share,
  Trash2,
  Waypoints,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { Group, Panel, Separator, usePanelRef, type PanelSize } from "react-resizable-panels";

import { Monogram } from "@/components/monogram";
import { createStudioClient, type StudioResult } from "@/lib/studio/api-client";
import { createDraft, draftOps, draftReducer, draftRequest, isDirty } from "@/lib/studio/draft";
import { followUps, STARTER_PROMPTS } from "@/lib/studio/follow-ups";
import { archetypeLabel, expiryLabel } from "@/lib/studio/labels";
import { errorNotice, WORKBENCH_COPY, type Notice } from "@/lib/studio/notices";
import { codeBriefFromSpec } from "@/lib/studio-code/target";
import {
  consoleFor,
  EMPTY_CONSOLE,
  fixRequest,
  recordBrowserChecks,
  recordFrameError,
  scopeOf,
  type ConsoleEntry,
  type ConsoleState,
} from "@/lib/studio/preview-console";
import {
  changeGate,
  headMoves,
  honestStates,
  requestMap,
  requestText,
  selectedVersionId,
  threadEntries,
  versionAllowance,
} from "@/lib/studio/workbench-model";
import { STUDIO_SETTINGS } from "@/flags";
import { cn } from "@/lib/utils";

import { useNow } from "../run/primitives";
import { AiPanel } from "../studio-ai/ai-panel";
import { BuildAsCodeButton } from "../studio-code/code-target";
import { DeployPanel } from "../studio-hosting/deploy-panel";
import { HostButton, HostedAppNotes } from "../studio-hosting/host-panel";
import { AutoDeployNotes } from "../studio-hosting/thread-notes";
import { ShipPanel } from "../studio-ship/ship-panel";
import { BackendNote } from "./backend-note";
import { CodeView } from "./code-view";
import { CompareView } from "./compare-view";
import { DataTab } from "./data-tab";
import { DraftBar, EditPanel } from "./edit-panel";
import { CHECKPOINT_COPY, HeadControls, UndoKeys, type HeadMove } from "./head-controls";
import { ImproveSuggestion, useImprovePrompt } from "./improve-prompt";
import { ChecksTab, TraceTab, type Highlight } from "./inspect-tabs";
import { LiveBuildPanel } from "./live-build-panel";
import { StudioNotice } from "./notice";
import { DeviceToggle, PreviewControls, PreviewPane, type DeviceWidth } from "./preview-pane";
import { ProjectSettingsPanel } from "./project-settings-tab";
import { EmptyChat, InlineError, Suggestions, UserMessage } from "./chat/messages";
import { PlanCard } from "./prompt-modes";
import { PreviewConsole } from "./preview-console";
import { panelId, StudioTabPanel, StudioTabs, type TabItem } from "./tabs";
import { useAttachments } from "./attachments";
import { ChangeComposer, lastUserText, ThreadPanel, type BlockScope } from "./thread-panel";
import { VersionStates } from "./version-states";
import {
  CHAT_DEFAULT,
  EDITOR_PANELS,
  Menu,
  MenuAction,
  MenuChoice,
  MenuSeparator,
  readEditorLayout,
  saveEditorLayout,
  useMediaQuery,
  useWorkbenchExtras,
} from "./workbench-extras";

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
  codeTier?: boolean;
}

type InspectTab = "checks" | "ai" | "ship" | "deploy" | "files" | "data" | "trace" | "settings";
type View = "preview" | InspectTab;
type Area = "chat" | "main";
type Loaded =
  { kind: "loading" } | { kind: "error"; notice: Notice } | { kind: "ready"; view: ProjectView };
type Cached = VersionView | "loading" | Notice;
type SettingsIntent = { kind: "rename" | "delete"; tick: number } | null;

const POLL_MS = 4_000;
const DRAFT_SETTLE_MS = 1_200;
const VIEW_GROUP = "studio-view";
const PRIMARY_VIEWS: ReadonlySet<View> = new Set(["preview", "files", "data", "checks"]);

const VIEWS: Record<
  View,
  { label: string; icon: LucideIcon; short: string; description: string; wide?: boolean }
> = {
  preview: {
    label: "Preview",
    icon: Eye,
    short: "The site as visitors see it",
    description: "The site as visitors see it.",
  },
  files: {
    label: "Code",
    icon: Code,
    short: "Read, search and download the files",
    description:
      "Every file this version serves: read it, search across files, copy or download it, and see what changed since the version it came from.",
    wide: true,
  },
  data: {
    label: "Data",
    icon: Database,
    short: "Datasets and project tables",
    description:
      "Datasets inside this version, CSV uploads to add new ones, and the project database when it is switched on.",
    wide: true,
  },
  checks: {
    label: "Checks",
    icon: ListChecks,
    short: "Check results for this version",
    description:
      "Checks Delegate ran on this version's exact files, and the ones your browser ran on the preview.",
  },
  ai: {
    label: "AI",
    icon: Bot,
    short: "Assistant and AI features",
    description:
      "The site assistant, the AI features this version declares, and the allowance they draw on.",
  },
  ship: {
    label: "Ship",
    icon: Share,
    short: "Download, share or open a pull request",
    description:
      "Download this version, open it in StackBlitz, share a link or open a pull request.",
  },
  deploy: {
    label: "Deploy",
    icon: CloudUpload,
    short: "Deploys to your Vercel account",
    description: "Deploy this project to your Vercel account and follow each deploy as it runs.",
  },
  settings: {
    label: "Settings",
    icon: Settings,
    short: "Name, sharing and deletion",
    description:
      "Name, description and sharing defaults, plus duplicating or deleting the project.",
  },
  trace: {
    label: "Trace",
    icon: Waypoints,
    short: "Runs, model calls and timings",
    description:
      "The runs behind this version, with every event, model call and tool call and their timings.",
  },
};

const HOST_SLOT =
  "relative flex max-w-60 shrink items-center [&_[role=alert]]:absolute [&_[role=alert]]:top-full [&_[role=alert]]:right-0 [&_[role=alert]]:z-50 [&_[role=alert]]:mt-2 [&_[role=alert]]:w-64 [&_[role=alert]]:rounded-lg [&_[role=alert]]:border [&_[role=alert]]:border-danger/30 [&_[role=alert]]:bg-danger-soft [&_[role=alert]]:px-3 [&_[role=alert]]:py-2 [&_[role=alert]]:shadow-md";

const SEPARATOR =
  "group/sep relative z-10 w-px shrink-0 bg-border outline-none transition-colors duration-150 data-[separator=active]:bg-accent data-[separator=focus]:bg-accent data-[separator=hover]:bg-accent/50";

const GRAB =
  "pointer-events-none absolute top-1/2 left-1/2 h-10 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent opacity-0 shadow-sm transition-opacity duration-150 group-data-[separator=active]/sep:opacity-100 group-data-[separator=focus]/sep:opacity-100 group-data-[separator=hover]/sep:opacity-100";

function isView(entry: Cached | undefined): entry is VersionView {
  return entry !== undefined && entry !== "loading" && "version" in entry;
}

function viewIcon(id: View | "chat"): ReactNode {
  const Icon = id === "chat" ? MessageSquare : VIEWS[id].icon;
  return <Icon aria-hidden="true" />;
}

function previewHref(projectId: string, versionId: string | null, path: string): string {
  const query = new URLSearchParams();
  if (versionId !== null) query.set("version", versionId);
  if (path !== "/") query.set("path", path);
  const search = query.toString();
  return `${studioPath(projectId)}/preview${search === "" ? "" : `?${search}`}`;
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
  const wide = useMediaQuery("(min-width: 64rem)");
  const roomy = useMediaQuery("(min-width: 40rem)");
  const [loaded, setLoaded] = useState<Loaded>({ kind: "loading" });
  const [cache, setCache] = useState<Record<string, Cached>>({});
  const [requested, setRequested] = useState<string | null>(initialVersionId);
  const [path, setPath] = useState("/");
  const [width, setWidth] = useState<DeviceWidth>("desktop");
  const [selectMode, setSelectMode] = useState(false);
  const [editing, setEditing] = useState(false);
  const [highlight, setHighlight] = useState<Highlight | null>(null);
  const [scope, setScope] = useState<BlockScope | null>(null);
  const [view, setView] = useState<View>("preview");
  const [area, setArea] = useState<Area>("main");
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
  const [reloadKey, setReloadKey] = useState(0);
  const [chatCollapsed, setChatCollapsed] = useState(false);
  const [settingsIntent, setSettingsIntent] = useState<SettingsIntent>(null);
  const [initialLayout] = useState(readEditorLayout);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const chatRef = usePanelRef();
  const files = useAttachments(client);
  const extras = useWorkbenchExtras(projectId);
  const [approving, setApproving] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [stoppedRun, setStoppedRun] = useState<string | null>(null);
  const [runNote, setRunNote] = useState<string | null>(null);
  const [outcomeRun, setOutcomeRun] = useState<string | null>(null);
  const [hiddenSuggestions, setHiddenSuggestions] = useState<string | null>(null);
  const [consoleState, setConsoleState] = useState<ConsoleState>(EMPTY_CONSOLE);
  const [browserReports, setBrowserReports] = useState<
    Readonly<Record<string, VerificationReport>>
  >({});
  const probed = useRef(new Set<string>());
  const [draftPreview, setDraftPreview] = useState<DraftPreview | null>(null);
  const [landed, setLanded] = useState(0);
  const [moving, setMoving] = useState<HeadMove | null>(null);
  const improve = useImprovePrompt(client, projectId);

  const expandChat = useCallback(() => {
    const panel = chatRef.current;
    if (panel?.isCollapsed() === true) panel.expand();
  }, [chatRef]);
  const revealChat = useCallback(() => {
    setArea("chat");
    expandChat();
  }, [expandChat]);
  const openView = useCallback((next: View) => {
    setView(next);
    setArea("main");
  }, []);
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

  const loadedView = loaded.kind === "ready" ? loaded.view : null;
  const head = loadedView?.head ?? null;
  const selectedId = loadedView === null ? null : selectedVersionId(loadedView, requested);
  const selectedEntry = selectedId === null ? undefined : cache[selectedId];
  const selectedView = isView(selectedEntry) ? selectedEntry : null;
  const headEntry = head === null ? undefined : cache[head.id];
  const headView = isView(headEntry) ? headEntry : null;
  const parentId = selectedView?.version.parentVersionId ?? null;
  const parentCached = parentId === null ? undefined : cache[parentId];
  const parentEntry = parentId === null ? "none" : isView(parentCached) ? parentCached : null;
  const basePreview =
    selectedView?.preview ??
    (selectedId !== null && selectedId === head?.id ? (loadedView?.preview ?? null) : null);
  const showingDraft =
    draftPreview !== null &&
    draftPreview.runId === (loadedView?.activeRun?.runId ?? null) &&
    requested === null &&
    view === "preview" &&
    comparing === null;
  const previewBundle = showingDraft ? draftPreview.bundle : basePreview;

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

  const activeRunId = loadedView?.activeRun?.runId ?? null;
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
    if (view === "files" && parentId !== null) ensure(parentId);
  }, [view, parentId, ensure]);

  useEffect(() => {
    if (activeRunId === null || landed === 0) return;
    let cancelled = false;
    const runId = activeRunId;
    const timer = setTimeout(() => {
      void client.draft(projectId, runId).then((result) => {
        if (!cancelled && result.ok) setDraftPreview(result.data);
      });
    }, DRAFT_SETTLE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [activeRunId, landed, client, projectId]);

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

  const handledIntent = useRef<number | null>(null);
  useEffect(() => {
    if (settingsIntent === null || view !== "settings") return;
    if (handledIntent.current === settingsIntent.tick) return;
    const panel = document.getElementById(panelId(VIEW_GROUP, "settings"));
    if (panel === null) return;
    const act = (): boolean => {
      if (settingsIntent.kind === "rename") {
        const field = panel.querySelector<HTMLInputElement>(
          'form[aria-label="Project settings"] input:not([disabled])',
        );
        if (field === null) return false;
        field.focus();
        field.select();
      } else {
        const danger = panel.querySelector('[aria-labelledby$="-danger"]');
        if (danger === null) return false;
        danger.scrollIntoView({ block: "start", behavior: "smooth" });
      }
      handledIntent.current = settingsIntent.tick;
      return true;
    };
    if (act()) return;
    const observer = new MutationObserver(() => {
      if (act()) observer.disconnect();
    });
    observer.observe(panel, { childList: true, subtree: true });
    const timer = setTimeout(() => {
      observer.disconnect();
    }, 4_000);
    return () => {
      observer.disconnect();
      clearTimeout(timer);
    };
  }, [settingsIntent, view]);

  const selectVersion = (versionId: string) => {
    setRequested(versionId === head?.id ? null : versionId);
    setHighlight(null);
    const url = versionId === head?.id ? studioPath(projectId) : studioPath(projectId, versionId);
    window.history.replaceState(window.history.state, "", url);
    openView("preview");
  };

  const startChange = async (
    change: Omit<CreateChangeRequest, "parentVersionId">,
  ): Promise<boolean> => {
    if (head === null) return false;
    setActionNotice(null);
    setRunFailure(null);
    setStoppedRun(null);
    setRunNote(null);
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

  const fillComposer = (text: string) => {
    setRequest(text);
    revealChat();
    requestAnimationFrame(() => {
      const node = composerRef.current;
      if (node === null) return;
      node.focus();
      node.setSelectionRange(text.length, text.length);
    });
  };

  const stopGeneration = () => {
    if (extras.chat.busy) {
      extras.chat.stop();
      return;
    }
    if (activeRunId === null || stopping) return;
    const runId = activeRunId;
    setStopping(true);
    void fetch(`/api/runs/${runId}/cancel`, { method: "POST" })
      .then((response) => {
        if (response.ok) {
          setStoppedRun(runId);
          setOutcomeRun(runId);
        } else
          setActionNotice({
            tone: "warning",
            title: "The build is still running",
            body: "It could not be stopped just now. Try again in a moment.",
            retryAfterSeconds: null,
            retryable: false,
          });
      })
      .catch(() => undefined)
      .finally(() => {
        setStopping(false);
        void refresh();
      });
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
    if (on) revealChat();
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

  const reportProbe = (probe: BrowserProbe) => {
    if (selectedView?.manifest.outputHash !== probe.outputHash) return;
    const versionId = selectedView.version.id;
    const key = `${versionId}:${probe.outputHash}`;
    if (probed.current.has(key)) return;
    probed.current.add(key);
    void client.reportProbe(projectId, versionId, probe).then((result) => {
      if (!result.ok) {
        probed.current.delete(key);
        return;
      }
      setBrowserReports((current) => ({ ...current, [versionId]: result.data.report }));
      setConsoleState((state) =>
        recordBrowserChecks(state, probe.outputHash, result.data.report.results),
      );
    });
  };

  const onFrameMessage = (message: FrameMessage) => {
    if (message.type === "navigated") setPath(message.path);
    if (message.type === "error" && previewBundle !== null) {
      const hash = previewBundle.outputHash;
      const pageId = previewBundle.pages.find((page) => page.path === path)?.pageId ?? null;
      setConsoleState((state) => recordFrameError(state, hash, message, pageId));
    }
    if (message.type === "probe" && !showingDraft) reportProbe(message.probe);
    if (message.type === "selected" && selectMode) {
      const page = selectedView?.spec.pages.find((candidate) => candidate.id === message.pageId);
      setScope({
        pageId: message.pageId,
        blockId: message.blockId,
        pageTitle: page?.title ?? message.pageId,
      });
      revealChat();
      requestAnimationFrame(() => composerRef.current?.focus());
    }
  };

  const onHighlight = (target: Highlight) => {
    setHighlight(target);
    const page = selectedView?.preview.pages.find(
      (candidate) => candidate.pageId === target.pageId,
    );
    if (page !== undefined) setPath(page.path);
    openView("preview");
  };

  const draftUndo = useCallback(() => {
    dispatch({ type: "undo" });
  }, []);
  const draftRedo = useCallback(() => {
    dispatch({ type: "redo" });
  }, []);

  const onCommitted = useCallback(() => {
    setRequested(null);
    void refresh();
  }, [refresh]);

  const onSettled = useCallback(
    (
      outcome: "completed" | "failed",
      error: string | null,
      result: { runId: string; summary: string | null; committed: boolean },
    ) => {
      setOutcomeRun(result.runId);
      if (outcome === "failed") setRunFailure(error ?? WORKBENCH_COPY.runFailed);
      else if (!result.committed && result.summary !== null) setRunNote(result.summary);
      void refresh();
    },
    [refresh],
  );

  if (loaded.kind === "loading") return <WorkbenchSkeleton />;
  if (loaded.kind === "error" || loadedView === null)
    return (
      <div className="flex h-dvh min-h-0 min-w-0 flex-col bg-bg">
        <div className="flex h-13 shrink-0 items-center border-b border-border px-2.5">
          <BackToProjects />
        </div>
        <div className="flex min-h-0 flex-1 animate-fade-in items-center justify-center overflow-y-auto p-4">
          <StudioNotice
            className="w-full max-w-lg"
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
                <Link href="/projects" className="btn btn-ghost btn-sm">
                  All projects
                </Link>
              </>
            }
          >
            {loaded.kind === "error" ? loaded.notice.body : WORKBENCH_COPY.notFound}
          </StudioNotice>
        </div>
      </div>
    );

  const project = loadedView;
  const gate = changeGate(project, now);
  const allowance = versionAllowance(project);
  const entries = threadEntries(project);
  const filesUsed = new Map(
    (project.filesUsed ?? []).map((run) => [run.runId, run.files] as const),
  );
  const expiry = expiryLabel(project.project.expiresAt, now);
  const states = honestStates(project, selectedView, now);
  const editDisabled = gate.allowed ? null : (gate.reason ?? WORKBENCH_COPY.editsDisabledRun);
  const pendingDatasets = draft.working.datasets.filter(
    (dataset) => !draft.base.datasets.some((existing) => existing.id === dataset.id),
  );
  const selectedNumber =
    project.versions.find((version) => version.id === selectedId)?.number ?? null;
  const openHref =
    previewBundle === null
      ? null
      : previewHref(projectId, selectedId === head?.id ? null : selectedId, path);
  const settingsOn = STUDIO_SETTINGS.projectSettings;

  const openChecks = selectedView?.version.checks?.failed ?? 0;
  const checksVersion =
    selectedView === null
      ? null
      : { ...selectedView, report: browserReports[selectedView.version.id] ?? selectedView.report };
  const moves = headMoves(project);
  const moveBlocked =
    activeRunId !== null
      ? WORKBENCH_COPY.runActive
      : gate.block === "expired"
        ? gate.reason
        : dirty
          ? "Save or discard your direct edits first."
          : null;
  const moveHead = (direction: HeadMove) => {
    const target = direction === "undo" ? moves.undo : moves.redo;
    if (target === null || head === null || moveBlocked !== null || moving !== null) return;
    setMoving(direction);
    setActionNotice(null);
    void client
      .moveHead(projectId, { versionId: target.id, expectedHeadId: head.id })
      .then((result) => {
        setMoving(null);
        if (!result.ok) {
          setActionNotice(errorNotice(result.error, "change"));
          return;
        }
        setRequested(null);
        window.history.replaceState(window.history.state, "", studioPath(projectId));
        setLoaded({ kind: "ready", view: result.data });
      });
  };
  const headControls =
    project.versions.length < 2 ? null : (
      <HeadControls moves={moves} blocked={moveBlocked} moving={moving} onMove={moveHead} />
    );
  const views: View[] = [
    "preview",
    "files",
    "data",
    "checks",
    "ai",
    "ship",
    ...(features.hosting === true ? (["deploy"] as const) : []),
    ...(settingsOn ? (["settings"] as const) : []),
    "trace",
  ];
  const inspectTabs = views.filter((id): id is InspectTab => id !== "preview");
  const tabItem = (id: View): TabItem<View> => ({
    id,
    label: VIEWS[id].label,
    icon: viewIcon(id),
    ...(id === "checks" && openChecks > 0
      ? { badge: <span className="badge badge-warning">{openChecks}</span> }
      : {}),
  });
  const overflow = views.filter((id) => !PRIMARY_VIEWS.has(id));
  const deskTabs = views
    .filter((id) => PRIMARY_VIEWS.has(id) || id === view)
    .map((id) => tabItem(id));
  const phoneActive: View | "chat" = area === "chat" ? "chat" : view;
  const phoneTabs: TabItem<View | "chat">[] = [
    { id: "chat", label: "Chat", icon: viewIcon("chat") },
    tabItem("preview"),
    ...(phoneActive !== "chat" && phoneActive !== "preview" ? [tabItem(phoneActive)] : []),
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
      onUndo={draftUndo}
      onRedo={draftRedo}
    />
  );

  const runHasVersion =
    activeRunId !== null && project.versions.some((version) => version.runId === activeRunId);
  const pendingRequest =
    activeRunId === null || runHasVersion
      ? null
      : (requestText(requestMap(project).get(activeRunId)) ?? lastChange?.request ?? null);

  const live =
    activeRunId === null ? null : (
      <div className="flex min-w-0 flex-col gap-2.5">
        {pendingRequest === null ? null : <UserMessage text={pendingRequest} />}
        <LiveBuildPanel
          key={activeRunId}
          runId={activeRunId}
          base={headView?.spec ?? null}
          onCommitted={onCommitted}
          onSettled={onSettled}
          onFocusBlock={(target) => {
            onHighlight({ pageId: target.pageId, blockId: target.blockId });
          }}
          onProgress={setLanded}
        />
      </div>
    );

  const retryLast =
    lastChange === null ? null : (
      <button
        type="button"
        className="btn btn-secondary btn-sm"
        disabled={!gate.allowed}
        onClick={() => {
          setStoppedRun(null);
          void startChange(lastChange);
        }}
      >
        Retry
      </button>
    );

  const outcomeCommitted =
    outcomeRun !== null && project.versions.some((version) => version.runId === outcomeRun);
  const dismissOutcome = (
    <button
      type="button"
      className="btn btn-ghost btn-sm"
      onClick={() => {
        setRunFailure(null);
        setStoppedRun(null);
        setRunNote(null);
      }}
    >
      Dismiss
    </button>
  );

  const outcome =
    activeRunId !== null ? null : stoppedRun !== null ? (
      <InlineError
        tone="neutral"
        title="You stopped the build"
        actions={
          <>
            {retryLast}
            {dismissOutcome}
          </>
        }
      >
        {outcomeCommitted
          ? "The version it had already committed is kept."
          : "Nothing new was committed. The preview still shows the last version."}
      </InlineError>
    ) : runFailure !== null ? (
      <InlineError
        title="The build stopped"
        details={runFailure}
        actions={
          <>
            {retryLast}
            {dismissOutcome}
          </>
        }
      >
        {WORKBENCH_COPY.runFailed}
      </InlineError>
    ) : runNote !== null ? (
      <InlineError
        tone="neutral"
        title="No new version this time"
        actions={
          <>
            {retryLast}
            {dismissOutcome}
          </>
        }
      >
        {runNote}
      </InlineError>
    ) : null;

  const failure =
    outcome === null ? null : (
      <div className="flex min-w-0 flex-col gap-2.5">
        {outcomeCommitted || lastChange?.request === undefined ? null : (
          <UserMessage text={lastChange.request} />
        )}
        {outcome}
      </div>
    );

  const idle =
    activeRunId === null &&
    !extras.chat.busy &&
    extras.plan.state.kind === "idle" &&
    extras.mode === "build" &&
    improve.state.kind === "idle" &&
    request === "";
  const ideas =
    idle && head !== null && hiddenSuggestions !== head.id && gate.allowed
      ? followUps(headView?.spec ?? null)
      : [];
  const suggestions =
    ideas.length === 0 ? null : (
      <Suggestions
        items={ideas}
        onPick={fillComposer}
        onDismiss={() => {
          setHiddenSuggestions(head?.id ?? null);
        }}
      />
    );

  const improvement =
    improve.state.kind === "idle" ? null : (
      <ImproveSuggestion prompt={improve} onUse={fillComposer} />
    );

  const fixFromConsole = (entries: readonly ConsoleEntry[]) => {
    const page = previewBundle?.pages.find((candidate) => candidate.path === path) ?? null;
    const target = scopeOf(entries);
    const scoped =
      target === null
        ? undefined
        : headView?.spec.pages
              .find((candidate) => candidate.id === target.pageId)
              ?.blocks.some((block) => block.id === target.blockId) === true
          ? headView.spec.pages.find((candidate) => candidate.id === target.pageId)
          : undefined;
    setScope(
      target === null || scoped === undefined
        ? null
        : { pageId: target.pageId, blockId: target.blockId, pageTitle: scoped.title },
    );
    if (extras.mode !== "build") extras.setMode("build");
    fillComposer(
      fixRequest(entries, { versionNumber: selectedNumber, pageTitle: page?.title ?? null }),
    );
  };

  const previewConsole = (
    <PreviewConsole
      entries={consoleFor(consoleState, previewBundle?.outputHash ?? null)}
      probed={
        !showingDraft &&
        selectedView !== null &&
        browserReports[selectedView.version.id] !== undefined
      }
      onFix={fixFromConsole}
      onShowBlock={(target) => {
        onHighlight({ pageId: target.pageId, blockId: target.blockId });
      }}
      onClear={() => {
        setConsoleState(EMPTY_CONSOLE);
      }}
      fixDisabled={gate.allowed ? null : gate.reason}
    />
  );

  const hostSlot =
    features.hostedApps === true && head !== null ? (
      <div className={HOST_SLOT}>
        <HostButton tier="kit" projectId={projectId} />
      </div>
    ) : null;

  const projectMenu = (
    <Menu
      label="Project"
      className="min-w-0 flex-1"
      triggerTitle={project.project.name}
      triggerClassName="btn btn-ghost btn-sm max-w-full min-w-0 shrink justify-start gap-1 px-2 text-sm font-semibold text-text"
      trigger={
        <>
          <span className="truncate">{project.project.name}</span>
          {activeRunId === null ? null : (
            <span
              title="A build is running"
              className="size-1.5 shrink-0 rounded-full bg-accent motion-safe:animate-pulse"
            >
              <span className="sr-only">Building</span>
            </span>
          )}
          <ChevronDown className="size-3.5 text-text-subtle" aria-hidden="true" />
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-1 px-2.5 pt-2 pb-2.5">
        <p className="truncate text-sm font-medium text-text">{project.project.name}</p>
        <p className="text-xs text-text-subtle tabular">
          {archetypeLabel(project.project.archetype)} ·{" "}
          {head === null ? "no version yet" : `v${String(head.number)}`} · {allowance.left} of{" "}
          {allowance.limit} versions left
        </p>
        {expiry === null ? null : (
          <span className={cn("badge self-start", expiry.urgent ? "badge-warning" : "")}>
            {expiry.text}
          </span>
        )}
      </div>
      <MenuSeparator />
      {settingsOn ? (
        <MenuAction
          icon={<Pencil aria-hidden="true" />}
          onSelect={() => {
            openView("settings");
            setSettingsIntent({ kind: "rename", tick: Date.now() });
          }}
        >
          Rename
        </MenuAction>
      ) : null}
      <MenuAction
        icon={<GitBranch aria-hidden="true" />}
        detail="Copy this version into a new project"
        disabled={branching || head === null}
        onSelect={branch}
      >
        {branching ? "Branching…" : "Branch"}
      </MenuAction>
      <MenuAction
        icon={<Download aria-hidden="true" />}
        detail={expiry === null ? "Zip, StackBlitz or a pull request" : "Download to keep it"}
        onSelect={() => {
          openView("ship");
        }}
      >
        Download
      </MenuAction>
      {settingsOn ? (
        <>
          <MenuAction
            icon={<Settings aria-hidden="true" />}
            onSelect={() => {
              openView("settings");
            }}
          >
            Project settings
          </MenuAction>
          <MenuSeparator />
          <MenuAction
            icon={<Trash2 aria-hidden="true" />}
            tone="danger"
            onSelect={() => {
              openView("settings");
              setSettingsIntent({ kind: "delete", tick: Date.now() });
            }}
          >
            Delete project…
          </MenuAction>
        </>
      ) : null}
    </Menu>
  );

  const historyMenu =
    project.versions.length === 0 ? null : (
      <Menu
        label="Version history"
        triggerTitle="Version history"
        align="end"
        panelClassName="w-80 max-h-[min(28rem,70dvh)] overflow-y-auto"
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
        <p className="px-2.5 pt-2 pb-2.5 text-xs text-text-muted text-pretty">{CHECKPOINT_COPY}</p>
        <MenuSeparator />
        {[...project.versions]
          .sort((a, b) => b.number - a.number)
          .map((version) => (
            <MenuChoice
              key={version.id}
              checked={version.id === selectedId}
              detail={version.label}
              aside={
                version.id === head?.id ? <span className="badge badge-accent">Current</span> : null
              }
              onSelect={() => {
                selectVersion(version.id);
              }}
            >
              <span className="tabular">v{version.number}</span>
            </MenuChoice>
          ))}
      </Menu>
    );

  const moreMenu = (items: readonly View[], align: "start" | "end") =>
    items.length === 0 ? null : (
      <Menu
        label="More views"
        triggerLabel="More views"
        align={align}
        className="shrink-0"
        panelClassName="w-72"
        triggerClassName="tab h-8 w-8 justify-center px-0 [&_svg]:size-4"
        trigger={<Ellipsis aria-hidden="true" />}
      >
        {items.map((id) => (
          <MenuChoice
            key={id}
            checked={area === "main" && view === id}
            icon={viewIcon(id)}
            detail={VIEWS[id].short}
            aside={
              id === "checks" && openChecks > 0 ? (
                <span className="badge badge-warning">{openChecks}</span>
              ) : null
            }
            onSelect={() => {
              openView(id);
            }}
          >
            {VIEWS[id].label}
          </MenuChoice>
        ))}
      </Menu>
    );

  const expiryButton =
    expiry === null ? null : (
      <button
        type="button"
        onClick={() => {
          openView("ship");
        }}
        className="btn btn-ghost btn-sm px-2"
        title="Projects expire; download to keep yours"
      >
        <span className={cn("badge", expiry.urgent ? "badge-warning" : "")}>{expiry.text}</span>
        <span className="hidden @6xl/bar:inline">Download to keep it</span>
      </button>
    );

  const previewTools =
    view !== "preview" ? null : comparing === null ? (
      <PreviewControls
        bundle={previewBundle}
        path={path}
        onPath={setPath}
        width={width}
        onWidth={setWidth}
        onReload={() => {
          setReloadKey((key) => key + 1);
        }}
        openHref={openHref}
        className="flex-1 animate-fade-in"
        widthsClassName="hidden @2xl/bar:block"
        openClassName="hidden @3xl/bar:block"
      />
    ) : (
      <div className="hidden animate-fade-in @2xl/bar:block">
        <DeviceToggle width={width} onWidth={setWidth} />
      </div>
    );

  const topBar = wide ? (
    <header className="relative z-30 flex h-13 shrink-0 items-center border-b border-border bg-bg">
      <h1 className="sr-only">{project.project.name}</h1>
      <div className="flex h-full w-(--editor-chat) min-w-64 shrink-0 items-center gap-0.5 pr-1.5 pl-2.5">
        <BackToProjects />
        {projectMenu}
        {historyMenu}
        {headControls}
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
            items={deskTabs}
            active={view}
            onChange={openView}
            inactiveClassName="px-2 @4xl/bar:px-3"
            inactiveLabelClassName="sr-only @4xl/bar:not-sr-only"
          />
          {moreMenu(overflow, "start")}
        </div>
        {previewTools ?? <span className="flex-1" />}
        <div className="ml-auto flex shrink items-center gap-1.5">
          <div className="hidden @5xl/bar:block">{expiryButton}</div>
          {hostSlot}
        </div>
      </div>
    </header>
  ) : (
    <header className="relative z-30 flex h-13 shrink-0 items-center gap-1 border-b border-border bg-bg px-2">
      <h1 className="sr-only">{project.project.name}</h1>
      <BackToProjects />
      {projectMenu}
      {roomy ? headControls : null}
      <div className="segmented shrink-0">
        <StudioTabs
          group={VIEW_GROUP}
          label="Editor view"
          variant="bare"
          items={phoneTabs}
          active={phoneActive}
          onChange={(id) => {
            if (id === "chat") setArea("chat");
            else openView(id);
          }}
          {...(roomy ? {} : { inactiveClassName: "px-2", inactiveLabelClassName: "sr-only" })}
        />
      </div>
      {moreMenu(inspectTabs, "end")}
      {roomy ? hostSlot : null}
    </header>
  );

  const chatSection = (
    <section
      id={wide ? undefined : panelId(VIEW_GROUP, "chat")}
      aria-label={editing ? "Direct edits" : "Thread"}
      inert={wide && chatCollapsed}
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-bg"
    >
      {editing && headView !== null ? (
        <div className="relative min-h-0 flex-1 overflow-y-auto">
          {wide && view === "preview" ? null : (
            <div className="sticky top-0 z-10 bg-bg">{draftBar}</div>
          )}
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
            const version = project.versions.find((candidate) => candidate.id === versionId);
            const from = version?.parentVersionId ?? null;
            if (from === null) return;
            ensure(from);
            ensure(versionId);
            setComparing({ from, to: versionId });
            openView("preview");
          }}
          onRestore={restore}
          restoring={restoring}
          canRestore={gate.allowed}
          filesUsed={filesUsed}
          bookmarks={extras.bookmarks.bookmarks}
          {...(STUDIO_SETTINGS.bookmarks ? { onBookmark: extras.bookmarks.onBookmark } : {})}
          chat={extras.chat.entries}
          onRetryChat={(question) => {
            extras.chat.ask(question, selectedId ?? undefined);
          }}
          onEditMessage={fillComposer}
          {...(gate.allowed ? { onDropFiles: files.add } : {})}
          footer={improvement ?? suggestions}
          empty={
            <EmptyChat
              title="What should we build next?"
              body="Describe a change and Delegate builds a new version, checks it and shows it in the preview."
              items={STARTER_PROMPTS}
              onPick={fillComposer}
            />
          }
          live={
            <>
              {live}
              {failure}
              {features.hosting === true ? (
                <AutoDeployNotes tier="kit" projectId={projectId} refreshKey={head?.id ?? null} />
              ) : null}
              {features.hostedApps === true ? (
                <HostedAppNotes tier="kit" projectId={projectId} refreshKey={head?.id ?? null} />
              ) : null}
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
            generating={extras.chat.busy || activeRunId !== null}
            onStop={stopGeneration}
            stopping={stopping}
            onRecall={() => lastUserText(entries, extras.chat.entries, pendingRequest)}
            improve={{ state: improve.state, onImprove: improve.improve }}
          />
        </ThreadPanel>
      )}
    </section>
  );

  const inspectPanel = (tab: InspectTab): ReactNode =>
    tab === "checks" ? (
      <ChecksTab version={checksVersion} highlight={highlight} onHighlight={onHighlight} />
    ) : tab === "ai" ? (
      <AiPanel project={project} version={selectedView} enabled={features.ai} />
    ) : tab === "ship" ? (
      <div className="flex flex-col gap-4">
        {features.hostedApps === true ? <HostButton tier="kit" projectId={projectId} /> : null}
        <ShipPanel
          project={project}
          version={selectedView}
          sharing={features.sharing}
          pullRequests={features.pullRequests}
          embeds={features.embeds === true}
          publicLinks={features.publicLinks === true}
        />
      </div>
    ) : tab === "deploy" ? (
      <DeployPanel tier="kit" projectId={projectId} hostedApps={features.hostedApps === true} />
    ) : tab === "files" ? (
      <CodeView client={client} projectId={projectId} version={selectedView} parent={parentEntry} />
    ) : tab === "data" ? (
      <div className="flex min-w-0 flex-col gap-6">
        <DataTab
          client={client}
          projectId={projectId}
          version={headView}
          gate={gate}
          pending={pendingDatasets}
          onBind={(dataset) => {
            dispatch({ type: "set_dataset", dataset });
            setEditing(true);
            expandChat();
          }}
          database={false}
        />
        <BackendNote
          brief={headView?.spec.context?.words ?? project.project.name}
          codeTier={features.codeTier === true}
        />
      </div>
    ) : tab === "settings" ? (
      <ProjectSettingsPanel
        projectId={projectId}
        kit={{
          saveMeta: async (meta) => {
            if (head === null) return "There is no version to change yet.";
            const result = await client.createChange(projectId, {
              parentVersionId: head.id,
              ops: [{ op: "set_meta", ...meta }],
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
    ) : (
      <TraceTab version={selectedView} activeRunId={activeRunId} />
    );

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
        {comparing === null ? (
          <PreviewPane
            bundle={previewBundle}
            path={path}
            width={width}
            selectMode={selectMode}
            onSelectMode={setSelectMode}
            editing={editing}
            onEditing={toggleEditing}
            editDisabled={editDisabled}
            canCompare={project.versions.length > 1}
            onCompare={() => {
              const to = selectedId ?? head?.id;
              const version = project.versions.find((candidate) => candidate.id === to);
              const from =
                version?.parentVersionId ??
                project.versions.find((candidate) => candidate.id !== to)?.id;
              if (to === undefined || from === undefined) return;
              ensure(from);
              ensure(to);
              setComparing({ from, to });
            }}
            highlight={highlight}
            onMessage={onFrameMessage}
            draftBar={editing || dirty ? draftBar : null}
            notices={
              showingDraft ? null : (
                <VersionStates
                  states={states}
                  versionNumber={selectedNumber}
                  {...(selectedView === null
                    ? {}
                    : {
                        outOfScopeAction: (
                          <BuildAsCodeButton brief={codeBriefFromSpec(selectedView.spec)} />
                        ),
                      })}
                />
              )
            }
            reloadKey={reloadKey}
            footer={previewConsole}
            {...(showingDraft
              ? {
                  badge: (
                    <span className="badge badge-accent shadow-sm">
                      Building: live draft, not saved yet
                    </span>
                  ),
                }
              : {})}
          />
        ) : (
          <CompareView
            client={client}
            versions={project.versions}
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
      </StudioTabPanel>
      {inspectTabs.map((tab) => (
        <StudioTabPanel
          key={tab}
          group={VIEW_GROUP}
          id={tab}
          active={view === tab}
          label={VIEWS[tab].label}
          className="@container/frame relative min-h-0 flex-1 overflow-y-auto overscroll-contain"
        >
          <div
            className={cn(
              "@container mx-auto flex w-full min-w-0 flex-col gap-6 px-4 pt-5 pb-10 @xl/frame:px-6 @xl/frame:pt-7 @4xl/frame:px-10 @4xl/frame:pt-9",
              VIEWS[tab].wide === true ? "max-w-6xl" : "max-w-4xl",
            )}
          >
            <header className="flex min-w-0 flex-col gap-1">
              <h2 className="title-section">{VIEWS[tab].label}</h2>
              <p className="text-sm text-text-muted text-pretty">
                {tab === "data"
                  ? "Datasets inside this version, and CSV uploads to add new ones."
                  : VIEWS[tab].description}
              </p>
            </header>
            {inspectPanel(tab)}
          </div>
        </StudioTabPanel>
      ))}
    </div>
  );

  const phonePreviewRow =
    view === "preview" && comparing === null ? (
      <div className="flex min-w-0 shrink-0 items-center gap-1.5 pb-2">
        <PreviewControls
          bundle={previewBundle}
          path={path}
          onPath={setPath}
          {...(roomy ? { width, onWidth: setWidth } : {})}
          onReload={() => {
            setReloadKey((key) => key + 1);
          }}
          openHref={openHref}
          versionNumber={selectedNumber}
          className="flex-1"
        />
        {roomy ? null : hostSlot}
      </div>
    ) : null;

  const notice =
    actionNotice === null ? null : (
      <div className="pointer-events-none absolute inset-x-0 top-15 z-40 flex justify-center px-4">
        <StudioNotice
          role="alert"
          compact
          className="pointer-events-auto w-full max-w-md animate-pop-in shadow-lg"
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
      <UndoKeys
        undo={() => {
          if (editing) draftUndo();
          else moveHead("undo");
        }}
        redo={() => {
          if (editing) draftRedo();
          else moveHead("redo");
        }}
      />
      {topBar}
      {notice}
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
          >
            <span aria-hidden="true" className={GRAB} />
          </Separator>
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
            {phonePreviewRow}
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
      className="flex h-dvh min-h-0 min-w-0 flex-col overflow-hidden bg-bg"
    >
      <div className="flex h-13 shrink-0 items-center border-b border-border">
        <div className="flex h-full min-w-0 flex-1 items-center gap-2 px-2.5 lg:w-[32%] lg:min-w-75 lg:flex-none">
          <span className="skeleton size-8 shrink-0 rounded-md" />
          <span className="skeleton h-4 w-40 max-w-[50%]" />
        </div>
        <div className="flex h-full min-w-0 items-center gap-2 px-2.5 lg:flex-1">
          <span className="skeleton hidden h-9 w-72 max-w-[50%] rounded-lg lg:block" />
          <span className="skeleton ml-auto h-8 w-28 shrink-0 rounded-md" />
        </div>
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="hidden w-[32%] min-w-75 shrink-0 flex-col border-r border-border lg:flex">
          <div className="flex min-h-0 flex-1 flex-col gap-7 overflow-hidden px-5 pt-5">
            {[0, 1, 2].map((row) => (
              <div key={row} className="flex flex-col gap-2.5">
                <span className="skeleton ml-auto h-9 w-2/3 rounded-2xl rounded-br-md" />
                <span className="skeleton h-10 rounded-xl" />
                <span className="skeleton h-4 w-24" />
              </div>
            ))}
          </div>
          <div className="px-4 pb-4">
            <span className="skeleton block h-24 rounded-2xl" />
          </div>
        </div>
        <div className="flex min-h-0 min-w-0 flex-1 bg-canvas p-2">
          <div className="flex flex-1 flex-col gap-4 overflow-hidden rounded-xl border border-border bg-bg p-8">
            <span className="skeleton h-3 w-24" />
            <span className="skeleton h-9 w-2/3" />
            <span className="skeleton h-4 w-1/2" />
            <span className="skeleton mt-4 h-64 w-full rounded-lg" />
          </div>
        </div>
      </div>
    </div>
  );
}
