"use client";

import {
  STUDIO_COPY,
  STUDIO_LIMITS,
  studioPath,
  type ProjectList,
  type StudioPlan,
  type StudioPromptMode,
} from "@delegate/studio";
import { ArrowRight, CornerDownLeft, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";

import { ModelPicker } from "@/components/model-picker/model-picker";
import { isByokEnabled } from "@/flags";
import { createStudioClient } from "@/lib/studio/api-client";
import { ATTACHMENT_UI_COPY } from "@/lib/studio/attachments";
import { archetypeLabel, expiryLabel, relativeTime } from "@/lib/studio/labels";
import { errorNotice, WORKBENCH_COPY, type Notice } from "@/lib/studio/notices";
import { listState } from "@/lib/studio/workbench-model";
import { STUDIO_SETTINGS } from "@/flags";
import { cn } from "@/lib/utils";

import { actionButton, Chip, Eyebrow, useNow } from "../run/primitives";
import {
  AttachButton,
  AttachmentChips,
  DropOverlay,
  useAttachments,
  useFileDrop,
} from "./attachments";
import { CsvButton, CsvPreviewCard, useCsvPick } from "./csv-preview";
import { BuildAgentLink, StudioAgentsSection } from "./agents/agent-entry";
import { StudioNotice } from "./notice";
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
    <div className="mx-auto flex w-full max-w-content flex-col gap-12 px-4 pt-12 pb-24 sm:px-6 md:pt-20">
      <header className="flex max-w-3xl flex-col gap-4">
        <Eyebrow>Studio</Eyebrow>
        <h1 className="font-serif text-display-sm tracking-display text-balance sm:text-display-md">
          Describe it. Get a working site.
        </h1>
        <p className="max-w-xl text-md text-text-muted text-pretty">
          The first version is assembled by code from your own words in seconds. Then a model writes
          it block by block, free unless you pick your own, and every version is checked on the
          exact files it serves.
        </p>
      </header>

      <section aria-labelledby={labelId} className="flex max-w-3xl flex-col gap-4">
        <div ref={setPanelHost} className="relative">
          <DropOverlay active={drop.dragging}>
            <form
              {...drop.handlers}
              onSubmit={(event) => {
                event.preventDefault();
                submit();
              }}
              className="group rounded-xl border border-border-strong bg-surface shadow-md transition-[border-color,box-shadow] focus-within:border-accent focus-within:shadow-[0_0_0_3px_var(--accent-soft),var(--elevation-md)]"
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
                className="block min-h-28 w-full resize-y rounded-t-xl bg-transparent px-5 pt-4 pb-2 text-lg text-text outline-none placeholder:text-text-subtle disabled:cursor-not-allowed"
              />
              <SkillMenu matches={menu.matches} active={menu.active} onPick={menu.pick} />
              <div className="flex min-h-12 flex-wrap items-center gap-2 border-t border-border py-2 pr-2 pl-3">
                {STUDIO_SETTINGS.modes ? (
                  <ModeSwitch mode={mode} onMode={setMode} showHint={false} />
                ) : null}
                <AttachButton
                  disabled={blocked}
                  onFiles={files.add}
                  {...(files.items.length === 0 ? {} : { describedBy: rulesId })}
                />
                <CsvButton
                  disabled={blocked}
                  onPick={(file) => {
                    void csv.pick(file);
                  }}
                />
                <span
                  id={hintId}
                  className="order-last min-w-0 basis-full text-xs text-text-subtle sm:order-none sm:flex-1 sm:basis-auto sm:truncate"
                >
                  {blocked && mode === "build"
                    ? "New projects are paused"
                    : files.busy
                      ? ATTACHMENT_UI_COPY.waiting
                      : `${MODE_COPY[mode].hint} Ctrl + Enter to ${MODE_COPY[mode].send.toLowerCase()}`}
                  <span className="font-mono tabular">
                    {" "}
                    · {brief.length}/{STUDIO_LIMITS.briefChars}
                  </span>
                </span>
                <div className="ml-auto flex min-w-0 max-w-full items-center gap-2">
                  {models ? (
                    <div className="min-w-0 sm:max-w-64">
                      <ModelPicker
                        onError={setModelError}
                        {...(panelHost === null ? {} : { panelHost })}
                      />
                    </div>
                  ) : null}
                  <button
                    type="submit"
                    aria-disabled={!canSubmit}
                    className={cn(
                      "inline-flex h-8 shrink-0 items-center gap-2 rounded-md px-3 text-sm font-medium transition-colors",
                      canSubmit
                        ? "bg-accent text-accent-fg hover:bg-accent/90"
                        : "cursor-not-allowed bg-surface-2 text-text-subtle",
                    )}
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
                        <CornerDownLeft
                          className="size-3.5"
                          strokeWidth={1.75}
                          aria-hidden="true"
                        />
                      </>
                    )}
                  </button>
                </div>
              </div>
            </form>
          </DropOverlay>
          <AttachmentChips items={files.items} onRemove={files.remove} rulesId={rulesId} />
        </div>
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
        <div className="flex flex-wrap items-center gap-x-1 gap-y-2 text-sm">
          <span className="mr-2 font-mono text-2xs tracking-label text-text-subtle uppercase">
            Try
          </span>
          {STUDIO_EXAMPLES.map((example) => (
            <button
              key={example}
              type="button"
              disabled={blocked}
              onClick={() => {
                setBrief(example);
                inputRef.current?.focus();
              }}
              className="inline-flex min-h-7 items-center rounded-md px-2 py-1 text-left text-xs text-text-muted transition-colors hover:bg-surface-2 hover:text-text disabled:opacity-60"
            >
              {example}
            </button>
          ))}
        </div>
        <p className="text-xs text-text-subtle">{STUDIO_COPY.outOfScope}</p>
        {agents ? <BuildAgentLink /> : null}
      </section>

      <ProjectListSection loaded={loaded} now={now} onRetry={load} />
      {agents ? <StudioAgentsSection /> : null}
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
      className="flex flex-col gap-4"
    >
      <div className="flex items-baseline justify-between gap-4 border-b border-border pb-3">
        <h2
          id="studio-projects"
          className="font-mono text-2xs tracking-label text-text-subtle uppercase"
        >
          Your projects
        </h2>
        {loaded.kind === "ready" ? (
          <span className="font-mono text-2xs text-text-subtle tabular">
            {loaded.list.allowance.projects.used} of {loaded.list.allowance.projects.limit}
          </span>
        ) : null}
      </div>
      {loaded.kind === "loading" ? (
        <ul aria-hidden="true" className="flex flex-col">
          {[0, 1].map((row) => (
            <li key={row} className="flex items-center gap-4 border-b border-border py-4">
              <span className="h-4 w-48 rounded bg-surface-2 motion-safe:animate-pulse" />
              <span className="ml-auto h-3 w-24 rounded bg-surface-2 motion-safe:animate-pulse" />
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
              <button type="button" className={actionButton} onClick={onRetry}>
                <RefreshCw className="size-3.5" aria-hidden="true" />
                Try again
              </button>
            ) : undefined
          }
        >
          {loaded.notice.body}
        </StudioNotice>
      ) : loaded.list.projects.length === 0 ? (
        <p className="max-w-xl text-sm text-text-muted">
          No projects yet. Describe one above: the first version appears in seconds, before any
          model is called.
        </p>
      ) : (
        <ul className="flex flex-col">
          {loaded.list.projects.map((project) => {
            const expiry = expiryLabel(project.expiresAt, now);
            return (
              <li key={project.id}>
                <Link
                  href={studioPath(project.id)}
                  className="group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 border-b border-border py-4 transition-colors hover:bg-surface-2/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus sm:grid-cols-[minmax(0,1fr)_7rem_10rem_9rem_6.5rem]"
                >
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="truncate text-base font-medium text-text">{project.name}</span>
                    <span className="text-xs text-text-muted">
                      {archetypeLabel(project.archetype)}
                    </span>
                  </span>
                  <span className="hidden font-mono text-xs text-text-muted tabular sm:block">
                    {project.versions} {project.versions === 1 ? "version" : "versions"}
                  </span>
                  <span className="hidden text-xs text-text-muted sm:block">
                    Changed {relativeTime(project.updatedAt, now)}
                  </span>
                  <span className="hidden sm:block">
                    {expiry === null ? null : (
                      <Chip tone={expiry.urgent ? "warning" : "neutral"}>{expiry.text}</Chip>
                    )}
                  </span>
                  <span className="flex items-center justify-end gap-2">
                    {project.activeRunId === null ? null : (
                      <Chip tone="accent">
                        <span
                          className="size-1.5 rounded-full bg-accent motion-safe:animate-pulse"
                          aria-hidden="true"
                        />
                        Building
                      </Chip>
                    )}
                    <ArrowRight
                      className="size-4 text-text-subtle transition-transform group-hover:translate-x-0.5"
                      aria-hidden="true"
                    />
                  </span>
                  <span className="col-span-2 flex flex-wrap gap-x-3 font-mono text-2xs text-text-subtle sm:hidden">
                    <span>
                      {project.versions} {project.versions === 1 ? "version" : "versions"}
                    </span>
                    <span>Changed {relativeTime(project.updatedAt, now)}</span>
                    {expiry === null ? null : (
                      <span className={expiry.urgent ? "text-warning" : ""}>{expiry.text}</span>
                    )}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {loaded.kind === "ready" && loaded.list.allowance.tier !== "member" ? (
        <p className="text-xs text-text-subtle">{STUDIO_COPY.retention}</p>
      ) : null}
    </section>
  );
}
