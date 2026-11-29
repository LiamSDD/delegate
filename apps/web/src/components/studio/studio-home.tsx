"use client";

import {
  STUDIO_COPY,
  STUDIO_LIMITS,
  studioPath,
  type ProjectCard as ProjectCardData,
  type ProjectList,
  type CodeTemplateId,
  type StudioPlan,
  type StudioPromptMode,
} from "@delegate/studio";
import { ArrowUp, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState } from "react";

import { ModelPicker } from "@/components/model-picker/model-picker";
import {
  ImproveButton,
  ImproveSuggestion,
  useImprovePrompt,
} from "@/components/studio/improve-prompt";
import { EmptyState } from "@/components/ui/page";
import { isByokEnabled } from "@/flags";
import { createStudioClient } from "@/lib/studio/api-client";
import { ATTACHMENT_UI_COPY } from "@/lib/studio/attachments";
import { archetypeLabel, expiryLabel, relativeTime } from "@/lib/studio/labels";
import { errorNotice, WORKBENCH_COPY, type Notice } from "@/lib/studio/notices";
import {
  codeAllowance,
  projectEntries,
  type ProjectEntry,
  type ProjectListState,
} from "@/lib/studio/project-list-store";
import { listState } from "@/lib/studio/workbench-model";
import { codeClient } from "@/lib/studio-code/client";
import { CODE_TEMPLATE_LABELS, codeStatus } from "@/lib/studio-code/labels";
import { codePickFor, needsCode, type BuildTarget } from "@/lib/studio-code/target";
import { STUDIO_SETTINGS } from "@/flags";
import { cn } from "@/lib/utils";

import { useNow } from "../run/primitives";
import {
  BuildTargetSwitch,
  CODE_TARGET_COPY,
  CodeTargetNote,
  useCodeOptions,
} from "../studio-code/code-target";
import { ProjectIcon, ProjectPreview } from "./project-preview";
import {
  AttachButton,
  AttachmentChips,
  DropOverlay,
  useAttachments,
  useFileDrop,
} from "./attachments";
import { CsvButton, CsvPreviewCard, useCsvPick } from "./csv-preview";
import { useProjectList } from "./use-project-list";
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
  useHydrated,
  useStudioPlan,
  useWorkspaceSkills,
} from "./prompt-modes";

const DRAFT_KEY = "delegate-studio-draft";

function readDraft(): string {
  try {
    return window.localStorage.getItem(DRAFT_KEY) ?? "";
  } catch {
    return "";
  }
}

function writeDraft(text: string): void {
  try {
    if (text === "") window.localStorage.removeItem(DRAFT_KEY);
    else window.localStorage.setItem(DRAFT_KEY, text.slice(0, 4_000));
  } catch {
    return;
  }
}

export const STUDIO_EXAMPLES: readonly string[] = [
  "A site for a dog walker in Leeds with prices and a booking request form",
  "A sales dashboard built from a CSV export",
  "A booking page with a request form for a clinic",
];

export function StudioHome({ models = isByokEnabled({}) }: { models?: boolean }) {
  const client = useMemo(() => createStudioClient(), []);
  const router = useRouter();
  const { state: listed } = useProjectList();
  const [brief, setBrief] = useState("");
  const hydrated = useHydrated();
  const [draftRestored, setDraftRestored] = useState(false);
  if (hydrated && !draftRestored) {
    setDraftRestored(true);
    setBrief(readDraft());
  }
  useEffect(() => {
    if (draftRestored) writeDraft(brief);
  }, [brief, draftRestored]);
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
  const [mode, setMode] = useState<StudioPromptMode>("build");
  const chat = useStudioChat(null);
  const plan = useStudioPlan(null);
  const skills = useWorkspaceSkills();
  const shortcut = usePromptModeShortcut(mode, setMode);
  const menu = useSkillMenu(brief, setBrief, inputRef, skills);
  const improve = useImprovePrompt(client);
  const codeOptions = useCodeOptions();
  const [chosenTarget, setTarget] = useState<BuildTarget>("site");
  const [chosenTemplate, setChosenTemplate] = useState<CodeTemplateId | null>(null);
  const [kitFallback, setKitFallback] = useState(false);

  const state = listed.kind === "ready" ? listState(listed.list) : null;
  const trimmed = brief.trim();
  const target: BuildTarget =
    mode === "build" && codeOptions.kind === "ready" ? chosenTarget : "site";
  const codeFull = listed.kind === "ready" ? codeAllowance(listed.list) : null;
  const codeBlocked = codeFull?.full === true;
  const pick =
    codeOptions.kind === "ready" && trimmed.length >= 3
      ? codePickFor(trimmed, codeOptions.templates, chosenTemplate)
      : null;
  const suggestion =
    target === "site" && mode === "build" && codeOptions.kind === "ready"
      ? needsCode(trimmed, codeOptions.templates)
      : null;
  const kitBlocked = state?.create.kind === "at_limit" || state?.create.kind === "storage_full";
  const blocked = target === "code" ? codeBlocked : kitBlocked;
  const drop = useFileDrop(files.add, blocked || target === "code");
  const canSubmit =
    mode === "chat"
      ? trimmed.length >= 1 && !chat.busy
      : target === "code"
        ? trimmed.length >= 3 && !starting && !codeBlocked && pick !== null
        : trimmed.length >= 3 &&
          !starting &&
          (mode === "plan" || !kitBlocked) &&
          !files.busy &&
          csv.state.kind !== "reading" &&
          csv.state.kind !== "invalid";

  const buildCode = (text: string) => {
    if (pick === null) return;
    setStarting(true);
    setStartError(null);
    setKitFallback(false);
    void codeClient.create({ brief: text, templateId: pick.templateId }).then((result) => {
      if (result.ok) {
        writeDraft("");
        router.push(studioPath(result.data.projectId));
        return;
      }
      setStarting(false);
      setKitFallback(result.error.kit && !kitBlocked);
      setStartError({
        tone: result.error.status === 429 || result.error.status === 409 ? "warning" : "danger",
        title:
          result.error.status === 429 ? "Code builds are busy" : "The code build did not start",
        body: result.error.message,
        retryAfterSeconds: result.error.retryAfterSeconds,
        retryable: result.error.status !== 409,
      });
    });
  };

  const build = (text: string, approved?: StudioPlan) => {
    setStarting(true);
    setStartError(null);
    setKitFallback(false);
    void client
      .createProject({
        brief: text,
        ...(csv.state.kind === "ready" ? { csv: csv.state.preview.upload } : {}),
        ...(files.refs.length === 0 ? {} : { attachments: files.refs }),
        ...(approved === undefined ? {} : { plan: approved }),
      })
      .then((result) => {
        if (result.ok) {
          writeDraft("");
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
    if (target === "code") buildCode(trimmed);
    else build(trimmed);
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="page flex flex-1 flex-col justify-center py-[clamp(2rem,1rem+4vw,4rem)]">
        <div className="@container mx-auto flex w-full max-w-3xl flex-col gap-[clamp(1.75rem,1.25rem+2vw,2.75rem)]">
          <header className="stagger flex flex-col items-center gap-4 text-center">
            <h1 className="title-hero max-w-[14ch]">Turn ideas into production work.</h1>
            <p className="lead max-w-xl">
              Describe the product, tool or page you need. Delegate plans it, writes the code,
              checks every version against what it ships, and gets it ready to host.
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
                            : "Describe what to build: who it is for and what it should do. Type / for a skill"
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
                        {mode === "build" && codeOptions.kind === "ready" ? (
                          <BuildTargetSwitch
                            target={target}
                            onTarget={(next) => {
                              setTarget(next);
                              setStartError(null);
                            }}
                          />
                        ) : null}
                        {target === "code" ? null : (
                          <>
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
                          </>
                        )}
                        {mode === "chat" ? null : (
                          <ImproveButton
                            value={brief}
                            state={improve.state}
                            onImprove={improve.improve}
                            disabled={blocked && mode === "build"}
                          />
                        )}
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
                              {target === "code"
                                ? "Starting the code build…"
                                : "Building the scaffold…"}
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
              {target === "code" && codeOptions.kind === "ready" ? (
                <CodeTargetNote
                  options={codeOptions}
                  pick={pick}
                  onChoose={setChosenTemplate}
                  full={codeFull?.full === true ? codeFull : null}
                />
              ) : suggestion === null ? null : (
                <p className="flex min-w-0 animate-fade-in flex-wrap items-center justify-center gap-x-2 gap-y-1 px-1 text-xs text-text-muted">
                  <span>
                    {CODE_TARGET_COPY.suggest} It {suggestion.reason}.
                  </span>
                  <button
                    type="button"
                    className="link font-medium"
                    onClick={() => {
                      setTarget("code");
                      setStartError(null);
                    }}
                  >
                    {CODE_TARGET_COPY.suggestAction}
                  </button>
                </p>
              )}
              <p id={hintId} className="px-1 text-center text-xs text-text-subtle text-pretty">
                {blocked && mode === "build"
                  ? target === "code"
                    ? "Code projects are full"
                    : "New projects are paused"
                  : files.busy
                    ? ATTACHMENT_UI_COPY.waiting
                    : `${target === "code" ? "Writes and checks a full app." : MODE_COPY[mode].hint} Ctrl + Enter to ${MODE_COPY[mode].send.toLowerCase()}`}
                <span className="tabular @xl:hidden">
                  {" "}
                  · {brief.length}/{STUDIO_LIMITS.briefChars}
                </span>
              </p>
            </div>

            <div className="flex flex-col gap-4 empty:hidden">
              <ImproveSuggestion
                prompt={improve}
                onUse={(text) => {
                  setBrief(text);
                  setStartError(null);
                  inputRef.current?.focus();
                }}
              />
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
                <StudioNotice
                  role="alert"
                  tone={startError.tone}
                  title={startError.title}
                  action={
                    kitFallback ? (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => {
                          setTarget("site");
                          build(trimmed);
                        }}
                      >
                        Build it as a site
                      </button>
                    ) : undefined
                  }
                >
                  {startError.body}
                </StudioNotice>
              )}
              {target === "site" && state?.create.kind === "at_limit" ? (
                <StudioNotice role="status" tone="warning" title="Project limit reached">
                  {WORKBENCH_COPY.projectLimit(state.create.used, state.create.limit)}
                </StudioNotice>
              ) : target === "site" && state?.create.kind === "storage_full" ? (
                <StudioNotice role="status" tone="warning" title="Storage is full">
                  {STUDIO_COPY.storageFull}
                </StudioNotice>
              ) : null}
            </div>

            <div className="flex max-w-full flex-wrap items-center justify-center gap-x-1 gap-y-1 text-xs text-text-subtle">
              <span className="mr-1">Try</span>
              {STUDIO_EXAMPLES.map((example, index) => (
                <span key={example} className="flex min-w-0 items-center gap-1">
                  {index === 0 ? null : <span aria-hidden="true">·</span>}
                  <button
                    type="button"
                    disabled={blocked}
                    onClick={() => {
                      setBrief(example);
                      inputRef.current?.focus();
                    }}
                    className="min-w-0 truncate rounded-sm px-1 py-0.5 text-text-muted underline-offset-4 transition-colors hover:text-text hover:underline disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {example}
                  </button>
                </span>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

export function ProjectsBrowser() {
  const { state, refresh } = useProjectList({ live: true });
  const now = useNow(true, 30_000);
  return (
    <ProjectListSection
      loaded={state}
      now={now}
      onRetry={() => {
        void refresh();
      }}
    />
  );
}

function ProjectListSection({
  loaded,
  now,
  onRetry,
}: {
  loaded: ProjectListState;
  now: number;
  onRetry: () => void;
}) {
  const notice = loaded.kind === "error" ? errorNotice(loaded.error, "list") : null;
  const entries = loaded.kind === "ready" ? projectEntries(loaded.list) : [];
  const code = loaded.kind === "ready" ? codeAllowance(loaded.list) : null;
  return (
    <section
      aria-labelledby="studio-projects"
      aria-busy={loaded.kind === "loading"}
      className="flex min-w-0 flex-col gap-4"
    >
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <h2 id="studio-projects" className="sr-only">
          Your projects
        </h2>
        {loaded.kind === "ready" ? (
          <span className="flex flex-wrap gap-x-3 text-xs text-text-subtle tabular">
            <span>
              Sites {loaded.list.allowance.projects.used} of {loaded.list.allowance.projects.limit}
            </span>
            {code === null ? null : (
              <span>
                Code projects {code.used} of {code.limit}
              </span>
            )}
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
      ) : notice !== null ? (
        <StudioNotice
          role="alert"
          tone={notice.tone}
          title={notice.title}
          action={
            notice.retryable ? (
              <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>
                Try again
              </button>
            ) : undefined
          }
        >
          {notice.body}
        </StudioNotice>
      ) : entries.length === 0 ? (
        <EmptyState
          title="No projects yet."
          description="Describe one on the home page: the first version appears in seconds."
          action={
            <Link href="/" className="btn btn-primary btn-sm">
              Describe a project
            </Link>
          }
        />
      ) : (
        <ul className="auto-grid [--auto-grid-min:15rem]">
          {entries.map((entry) =>
            entry.tier === "kit" ? (
              <ProjectCard key={entry.id} project={entry.project} card={entry.card} now={now} />
            ) : (
              <CodeProjectCard key={entry.id} project={entry.project} now={now} />
            ),
          )}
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

function ProjectCard({
  project,
  card,
  now,
}: {
  project: ProjectSummary;
  card: ProjectCardData | undefined;
  now: number;
}) {
  const expiry = expiryLabel(project.expiresAt, now);
  const building = project.activeRunId !== null;
  return (
    <li className="min-w-0">
      <Link
        href={studioPath(project.id)}
        className="card card-interactive flex h-full min-w-0 flex-col overflow-hidden"
      >
        <ProjectPreview
          card={card}
          versionKey={project.headVersionId}
          name={project.name}
          fallback={initialsOf(project.name)}
          building={building}
        />
        <span className="flex min-w-0 flex-1 flex-col gap-2 p-3.5">
          <span className="flex min-w-0 items-center gap-2.5">
            <ProjectIcon
              brand={card?.brand ?? null}
              fallback={initialsOf(project.name)}
              className="size-8 text-xs"
            />
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="title-card truncate">{project.name}</span>
              <span className="truncate text-xs text-text-subtle">
                {archetypeLabel(project.archetype)}
              </span>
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
          {expiry === null ? null : (
            <span className="mt-auto flex min-w-0 flex-wrap items-center gap-1.5 pt-1">
              <span
                className={cn(
                  badgeClass(expiry.urgent ? "warning" : "neutral"),
                  "max-w-full truncate",
                )}
              >
                {expiry.text}
              </span>
            </span>
          )}
        </span>
      </Link>
    </li>
  );
}

function CodeProjectCard({
  project,
  now,
}: {
  project: Extract<ProjectEntry, { tier: "code" }>["project"];
  now: number;
}) {
  const expiry = expiryLabel(project.expiresAt, now);
  const status = codeStatus(project.head);
  const fallback = initialsOf(project.name);
  return (
    <li className="min-w-0">
      <Link
        href={studioPath(project.id)}
        className="card card-interactive flex h-full min-w-0 flex-col overflow-hidden"
      >
        <ProjectPreview
          card={{ previewPath: project.previewPath, brand: null }}
          versionKey={project.headVersionId}
          name={project.name}
          fallback={fallback}
          building={project.activeRunId !== null}
        />
        <span className="flex min-w-0 flex-1 flex-col gap-2 p-3.5">
          <span className="flex min-w-0 items-center gap-2.5">
            <ProjectIcon brand={null} fallback={fallback} className="size-8 text-xs" />
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="title-card truncate">{project.name}</span>
              <span className="truncate text-xs text-text-subtle">
                Code · {CODE_TEMPLATE_LABELS[project.templateId]}
              </span>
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
          <span className="mt-auto flex min-w-0 flex-wrap items-center gap-1.5 pt-1">
            <span className={cn(badgeClass(status.tone), "max-w-full truncate")}>
              {status.label}
            </span>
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
        </span>
      </Link>
    </li>
  );
}
