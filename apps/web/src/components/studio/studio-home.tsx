"use client";

import {
  STUDIO_COPY,
  STUDIO_LIMITS,
  studioPath,
  type ProjectList,
  type StudioPlan,
  type StudioPromptMode,
} from "@delegate/studio";
import { ArrowUp, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";

import { ModelPicker } from "@/components/model-picker/model-picker";
import { EmptyState, PageShell } from "@/components/ui/page";
import { isByokEnabled } from "@/flags";
import { createStudioClient } from "@/lib/studio/api-client";
import { ATTACHMENT_UI_COPY } from "@/lib/studio/attachments";
import { archetypeKind, archetypeLabel, expiryLabel, relativeTime } from "@/lib/studio/labels";
import { errorNotice, WORKBENCH_COPY, type Notice } from "@/lib/studio/notices";
import { listState } from "@/lib/studio/workbench-model";
import { STUDIO_SETTINGS } from "@/flags";
import { cn } from "@/lib/utils";

import { useNow } from "../run/primitives";
import {
  AttachButton,
  AttachmentChips,
  DropOverlay,
  useAttachments,
  useFileDrop,
} from "./attachments";
import { CsvButton, CsvPreviewCard, useCsvPick } from "./csv-preview";
import { BuildAgentLink, StudioAgentsSection } from "./agents/agent-entry";
import { badgeClass, StudioNotice } from "./notice";
import {
  ChatTurns,
  MODE_COPY,
  ModeSwitch,
  PlanCard,
  SkillMenu,
  usePromptModeShortcut,
  useSkillMenu,
  useStudioChat,
  useStudioPlan,
  useWorkspaceSkills,
} from "./prompt-modes";

export const STUDIO_EXAMPLES: readonly string[] = [
  "A landing page for a dog-walking business in Leeds with booking requests",
  "A reading tracker: title, author, status and a rating for each book",
  "A dashboard of monthly sales from a CSV",
];

type Loaded =
  { kind: "loading" } | { kind: "error"; notice: Notice } | { kind: "ready"; list: ProjectList };

export function StudioHome({
  models = isByokEnabled({}),
  agents = false,
}: {
  models?: boolean;
  agents?: boolean;
}) {
  const client = useMemo(() => createStudioClient(), []);
  const router = useRouter();
  const [loaded, setLoaded] = useState<Loaded>({ kind: "loading" });
  const [brief, setBrief] = useState("");
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<Notice | null>(null);
  const [modelError, setModelError] = useState<string | null>(null);
  const [panelHost, setPanelHost] = useState<HTMLDivElement | null>(null);
  const csv = useCsvPick();
  const files = useAttachments(client);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const labelId = useId();
  const hintId = useId();
  const rulesId = useId();
  const now = useNow(true, 30_000);
  const [mode, setMode] = useState<StudioPromptMode>("build");
  const chat = useStudioChat(null);
  const plan = useStudioPlan(null);
  const skills = useWorkspaceSkills();
  const shortcut = usePromptModeShortcut(mode, setMode);
  const menu = useSkillMenu(brief, setBrief, inputRef, skills);

  const fetchList = useCallback(
    () =>
      client.listProjects().then((result) => {
        setLoaded(
          result.ok
            ? { kind: "ready", list: result.data }
            : { kind: "error", notice: errorNotice(result.error, "list") },
        );
      }),
    [client],
  );

  useEffect(() => {
    void fetchList();
  }, [fetchList]);

  const load = () => {
    setLoaded({ kind: "loading" });
    void fetchList();
  };

  const state = loaded.kind === "ready" ? listState(loaded.list) : null;
  const blocked = state?.create.kind === "at_limit" || state?.create.kind === "storage_full";
  const drop = useFileDrop(files.add, blocked);
  const trimmed = brief.trim();
  const canSubmit =
    mode === "chat"
      ? trimmed.length >= 1 && !chat.busy
      : trimmed.length >= 3 &&
        !starting &&
        (mode === "plan" || !blocked) &&
        !files.busy &&
        csv.state.kind !== "reading" &&
        csv.state.kind !== "invalid";

  const build = (text: string, approved?: StudioPlan) => {
    setStarting(true);
    setStartError(null);
    void client
      .createProject({
        brief: text,
        ...(csv.state.kind === "ready" ? { csv: csv.state.preview.upload } : {}),
        ...(files.refs.length === 0 ? {} : { attachments: files.refs }),
        ...(approved === undefined ? {} : { plan: approved }),
      })
      .then((result) => {
        if (result.ok) {
          router.push(studioPath(result.data.projectId));
          return;
        }
        setStarting(false);
        setStartError(errorNotice(result.error, csv.state.kind === "ready" ? "dataset" : "create"));
      });
  };

  const submit = () => {
    if (!canSubmit) {
      inputRef.current?.focus();
      return;
    }
    if (mode === "chat") {
      chat.ask(trimmed);
      setBrief("");
      return;
    }
    if (mode === "plan") {
      plan.draft(trimmed);
      return;
    }
    build(trimmed);
  };

  return (
    <div className="flex min-w-0 flex-col">
      <div className="hero-backdrop page pt-[clamp(2.5rem,1rem+6vw,6.5rem)] pb-[clamp(1rem,0.5rem+2vw,2rem)]">
        <div className="@container mx-auto flex w-full max-w-3xl flex-col gap-[clamp(1.5rem,1rem+2vw,2.5rem)]">
          <header className="flex flex-col items-center gap-4 text-center">
            <p className="eyebrow">Studio</p>
            <h1 className="title-hero max-w-[16ch]">Describe it. Get a working site.</h1>
            <p className="lead max-w-2xl">
              The first version is assembled by code from your own words in seconds. Then a model
              writes it block by block, free unless you pick your own, and every version is checked
              on the exact files it serves.
            </p>
          </header>

          <section
            aria-labelledby={labelId}
            className="flex flex-col gap-[clamp(1.25rem,1rem+1.5vw,2rem)]"
          >
            <div className="flex flex-col gap-2.5">
              <div ref={setPanelHost} className="relative">
                <DropOverlay active={drop.dragging}>
                  <form
                    {...drop.handlers}
                    onSubmit={(event) => {
                      event.preventDefault();
                      submit();
                    }}
                    className="panel flex flex-col shadow-md transition-[border-color,box-shadow] duration-200 focus-within:border-accent/50 focus-within:ring-4 focus-within:ring-accent/20"
                  >
                    <label id={labelId} htmlFor="studio-brief" className="sr-only">
                      Describe the site or app to build
                    </label>
                    <textarea
                      id="studio-brief"
                      ref={inputRef}
                      value={brief}
                      rows={3}
                      maxLength={STUDIO_LIMITS.briefChars}
                      onChange={(event) => {
                        setBrief(event.target.value);
                        setStartError(null);
                        menu.track(event.target);
                      }}
                      onSelect={(event) => {
                        menu.track(event.currentTarget);
                      }}
                      onKeyDown={(event) => {
                        if (shortcut(event) || menu.onKeyDown(event)) return;
                        if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                          event.preventDefault();
                          submit();
                        }
                      }}
                      placeholder={
                        mode === "chat"
                          ? "Ask how Studio works, what it can build, how to do something…"
                          : mode === "plan"
                            ? "Describe it, and get a plan to review before anything is built"
                            : "A site or a browser-only app, in your own words. Type / for a skill"
                      }
                      aria-describedby={hintId}
                      disabled={blocked && mode === "build"}
                      className="block max-h-[min(24rem,50dvh)] min-h-28 w-full resize-none overflow-y-auto bg-transparent px-4 pt-4 pb-2 text-base text-text outline-none field-sizing-content placeholder:text-text-subtle disabled:cursor-not-allowed @md:min-h-32 @md:px-5 @md:pt-5"
                    />
                    <SkillMenu matches={menu.matches} active={menu.active} onPick={menu.pick} />
                    {files.items.length === 0 ? null : (
                      <div className="px-3 pb-1 @md:px-4">
                        <AttachmentChips
                          items={files.items}
                          onRemove={files.remove}
                          rulesId={rulesId}
                        />
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-2 px-2.5 pb-2.5 @md:px-3 @md:pb-3">
                      <div className="flex min-w-0 items-center gap-1">
                        {STUDIO_SETTINGS.modes ? (
                          <ModeSwitch mode={mode} onMode={setMode} showHint={false} />
                        ) : null}
                        <AttachButton
                          collapse
                          disabled={blocked}
                          onFiles={files.add}
                          {...(files.items.length === 0 ? {} : { describedBy: rulesId })}
                        />
                        <CsvButton
                          collapse
                          disabled={blocked}
                          onPick={(file) => {
                            void csv.pick(file);
                          }}
                        />
                      </div>
                      <div className="ml-auto flex min-w-0 max-w-full items-center gap-1.5">
                        {models ? (
                          <div className="min-w-0 @lg:max-w-56">
                            <ModelPicker
                              onError={setModelError}
                              {...(panelHost === null ? {} : { panelHost })}
                            />
                          </div>
                        ) : null}
                        <span className="hidden shrink-0 px-1 text-xs text-text-subtle tabular @xl:inline">
                          {brief.length}/{STUDIO_LIMITS.briefChars}
                        </span>
                        <button
                          type="submit"
                          aria-disabled={!canSubmit}
                          className="btn btn-primary btn-sm aria-disabled:pointer-events-auto"
                        >
                          {starting ? (
                            <>
                              <RefreshCw
                                className="size-3.5 motion-safe:animate-spin"
                                aria-hidden="true"
                              />
                              Building the scaffold…
                            </>
                          ) : (
                            <>
                              {MODE_COPY[mode].send}
                              <ArrowUp className="size-3.5" strokeWidth={2} aria-hidden="true" />
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  </form>
                </DropOverlay>
              </div>
              <p id={hintId} className="px-1 text-center text-xs text-text-subtle text-pretty">
                {blocked && mode === "build"
                  ? "New projects are paused"
                  : files.busy
                    ? ATTACHMENT_UI_COPY.waiting
                    : `${MODE_COPY[mode].hint} Ctrl + Enter to ${MODE_COPY[mode].send.toLowerCase()}`}
                <span className="tabular @xl:hidden">
                  {" "}
                  · {brief.length}/{STUDIO_LIMITS.briefChars}
                </span>
              </p>
            </div>

            <div className="flex flex-col gap-4 empty:hidden">
              <CsvPreviewCard state={csv.state} onClear={csv.clear} />
              {modelError === null ? null : (
                <StudioNotice role="alert" tone="danger" title={modelError} />
              )}
              <ChatTurns entries={chat.entries} />
              <PlanCard
                state={plan.state}
                onEdit={plan.edit}
                onDiscard={plan.discard}
                onRetry={plan.draft}
                approving={starting}
                approveDisabled={blocked ? "New projects are paused" : null}
                approveLabel="Approve and build"
                onApprove={(approved, text) => {
                  build(text, approved);
                }}
              />
              {startError === null ? null : (
                <StudioNotice role="alert" tone={startError.tone} title={startError.title}>
                  {startError.body}
                </StudioNotice>
              )}
              {state?.create.kind === "at_limit" ? (
                <StudioNotice role="status" tone="warning" title="Project limit reached">
                  {WORKBENCH_COPY.projectLimit(state.create.used, state.create.limit)}
                </StudioNotice>
              ) : state?.create.kind === "storage_full" ? (
                <StudioNotice role="status" tone="warning" title="Storage is full">
                  {STUDIO_COPY.storageFull}
                </StudioNotice>
              ) : null}
            </div>

            <div className="flex flex-col items-center gap-4">
              <div className="flex max-w-full flex-wrap items-center justify-center gap-2">
                <span className="text-xs text-text-subtle">Try</span>
                {STUDIO_EXAMPLES.map((example) => (
                  <button
                    key={example}
                    type="button"
                    disabled={blocked}
                    onClick={() => {
                      setBrief(example);
                      inputRef.current?.focus();
                    }}
                    className="chip max-w-full disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <span className="min-w-0 truncate">{example}</span>
                  </button>
                ))}
              </div>
              <p className="max-w-xl text-center text-xs text-text-subtle text-pretty">
                {STUDIO_COPY.outOfScope}
              </p>
              {agents ? (
                <div className="flex justify-center">
                  <BuildAgentLink />
                </div>
              ) : null}
            </div>
          </section>
        </div>
      </div>

      <PageShell className="pt-[clamp(1.5rem,1rem+2vw,2.5rem)]">
        <ProjectListSection loaded={loaded} now={now} onRetry={load} />
        {agents ? <StudioAgentsSection /> : null}
      </PageShell>
    </div>
  );
}

function ProjectListSection({
  loaded,
  now,
  onRetry,
}: {
  loaded: Loaded;
  now: number;
  onRetry: () => void;
}) {
  return (
    <section
      aria-labelledby="studio-projects"
      aria-busy={loaded.kind === "loading"}
      className="flex min-w-0 flex-col gap-4"
    >
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <h2 id="studio-projects" className="title-section">
          Your projects
        </h2>
        {loaded.kind === "ready" ? (
          <span className="text-xs text-text-subtle tabular">
            {loaded.list.allowance.projects.used} of {loaded.list.allowance.projects.limit}
          </span>
        ) : null}
      </div>
      {loaded.kind === "loading" ? (
        <ul aria-hidden="true" className="auto-grid [--auto-grid-min:15rem]">
          {[0, 1, 2].map((card) => (
            <li key={card} className="card flex flex-col overflow-hidden">
              <span className="skeleton block aspect-[16/10] rounded-none" />
              <span className="flex flex-col gap-2 p-3.5">
                <span className="skeleton h-4 w-3/4" />
                <span className="skeleton h-3 w-1/3" />
                <span className="skeleton h-3 w-1/2" />
              </span>
            </li>
          ))}
        </ul>
      ) : loaded.kind === "error" ? (
        <StudioNotice
          role="alert"
          tone={loaded.notice.tone}
          title={loaded.notice.title}
          action={
            loaded.notice.retryable ? (
              <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>
                Try again
              </button>
            ) : undefined
          }
        >
          {loaded.notice.body}
        </StudioNotice>
      ) : loaded.list.projects.length === 0 ? (
        <EmptyState
          title="No projects yet."
          description="Describe one above: the first version appears in seconds, before any model is called."
          action={
            <a href="#studio-brief" className="btn btn-secondary btn-sm">
              Describe a project
            </a>
          }
        />
      ) : (
        <ul className="auto-grid [--auto-grid-min:15rem]">
          {loaded.list.projects.map((project) => (
            <ProjectCard key={project.id} project={project} now={now} />
          ))}
        </ul>
      )}
      {loaded.kind === "ready" && loaded.list.allowance.tier !== "member" ? (
        <p className="text-xs text-text-subtle text-pretty">{STUDIO_COPY.retention}</p>
      ) : null}
    </section>
  );
}

type ProjectSummary = ProjectList["projects"][number];

function initialsOf(name: string): string {
  const words = name
    .split(/\s+/)
    .map((word) => word.replace(/[^\p{L}\p{N}]/gu, ""))
    .filter((word) => word !== "");
  const letters = words
    .slice(0, 2)
    .map((word) => word.charAt(0))
    .join("");
  return letters === "" ? "·" : letters.toLocaleUpperCase("en-GB");
}

function ProjectCard({ project, now }: { project: ProjectSummary; now: number }) {
  const expiry = expiryLabel(project.expiresAt, now);
  const building = project.activeRunId !== null;
  return (
    <li className="min-w-0">
      <Link
        href={studioPath(project.id)}
        className="card card-interactive flex h-full min-w-0 flex-col overflow-hidden"
      >
        <ProjectThumb
          initials={initialsOf(project.name)}
          kind={archetypeKind(project.archetype)}
          building={building}
        />
        <span className="flex min-w-0 flex-1 flex-col gap-2 p-3.5">
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="title-card truncate">{project.name}</span>
            <span className="truncate text-xs text-text-subtle">
              {archetypeLabel(project.archetype)}
            </span>
          </span>
          <span className="flex min-w-0 flex-wrap gap-x-1.5 text-xs text-text-muted tabular">
            <span>
              {project.versions} {project.versions === 1 ? "version" : "versions"}
            </span>
            <span aria-hidden="true" className="text-text-subtle">
              ·
            </span>
            <span className="min-w-0 truncate">Changed {relativeTime(project.updatedAt, now)}</span>
          </span>
          {building || expiry !== null ? (
            <span className="mt-auto flex min-w-0 flex-wrap items-center gap-1.5 pt-1">
              {building ? (
                <span className={badgeClass("accent")}>
                  <span
                    className="size-1.5 rounded-full bg-accent motion-safe:animate-pulse"
                    aria-hidden="true"
                  />
                  Building
                </span>
              ) : null}
              {expiry === null ? null : (
                <span
                  className={cn(
                    badgeClass(expiry.urgent ? "warning" : "neutral"),
                    "max-w-full truncate",
                  )}
                >
                  {expiry.text}
                </span>
              )}
            </span>
          ) : null}
        </span>
      </Link>
    </li>
  );
}

function ProjectThumb({
  initials,
  kind,
  building,
}: {
  initials: string;
  kind: string;
  building: boolean;
}) {
  return (
    <span
      aria-hidden="true"
      className="relative block aspect-[16/10] overflow-hidden border-b border-border bg-surface-2"
    >
      <span className="absolute inset-x-[9%] top-[13%] bottom-0 flex flex-col overflow-hidden rounded-t-md border border-b-0 border-border bg-surface shadow-xs">
        <span className="flex items-center gap-1 border-b border-border px-2 py-1.5">
          <span className="size-1.5 rounded-full bg-border-strong" />
          <span className="size-1.5 rounded-full bg-border-strong" />
          <span
            className={cn(
              "size-1.5 rounded-full",
              building ? "bg-accent motion-safe:animate-pulse" : "bg-border-strong",
            )}
          />
          <span className="ml-auto text-2xs leading-none text-text-subtle">{kind}</span>
        </span>
        <span className="flex min-h-0 flex-1 gap-2.5 p-2.5">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-md border border-border bg-surface-2 text-sm font-semibold tracking-heading text-text-muted">
            {initials}
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-1.5 pt-0.5">
            <Wireframe kind={kind} />
          </span>
        </span>
      </span>
    </span>
  );
}

function Wireframe({ kind }: { kind: string }) {
  const bar = "block h-1.5 rounded-full bg-surface-3";
  if (kind === "dashboard")
    return (
      <>
        <span className={cn(bar, "w-2/5")} />
        <span className="mt-1 grid grid-cols-3 gap-1.5">
          {[0, 1, 2].map((cell) => (
            <span key={cell} className="h-5 rounded-sm border border-border bg-surface-2" />
          ))}
        </span>
        <span className="mt-1 flex h-8 items-end gap-1">
          {[45, 70, 55, 85, 60, 95, 75].map((height, index) => (
            <span
              key={index}
              className="flex-1 rounded-t-xs bg-surface-3"
              style={{ height: `${String(height)}%` }}
            />
          ))}
        </span>
      </>
    );
  if (kind === "app")
    return (
      <>
        <span className={cn(bar, "w-1/2")} />
        {[0, 1, 2, 3].map((row) => (
          <span
            key={row}
            className="mt-0.5 flex items-center gap-1.5 rounded-sm border border-border px-1.5 py-1"
          >
            <span className="size-1.5 shrink-0 rounded-full bg-surface-3" />
            <span className={cn(bar, row % 2 === 0 ? "w-3/5" : "w-2/5")} />
          </span>
        ))}
      </>
    );
  if (kind === "docs")
    return (
      <span className="flex gap-2">
        <span className="flex w-1/4 flex-col gap-1.5">
          {[0, 1, 2, 3].map((row) => (
            <span key={row} className={bar} />
          ))}
        </span>
        <span className="flex flex-1 flex-col gap-1.5">
          <span className={cn(bar, "h-2 w-3/5")} />
          {["w-full", "w-11/12", "w-4/5", "w-full", "w-2/3"].map((width, index) => (
            <span key={index} className={cn(bar, width)} />
          ))}
        </span>
      </span>
    );
  return (
    <>
      <span className={cn(bar, "h-2 w-4/5")} />
      <span className={cn(bar, "w-3/5")} />
      <span className="mt-1 block h-3 w-12 rounded-sm bg-surface-3" />
      <span className="mt-1.5 grid grid-cols-3 gap-1.5">
        {[0, 1, 2].map((cell) => (
          <span key={cell} className="h-6 rounded-sm border border-border bg-surface-2" />
        ))}
      </span>
    </>
  );
}
