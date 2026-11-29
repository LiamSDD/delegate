"use client";

import {
  STUDIO_COPY,
  STUDIO_LIMITS,
  studioPath,
  type ProjectList,
  type StudioPlan,
  type StudioPromptMode,
} from "@delegate/studio";
import { CornerDownLeft, RefreshCw } from "lucide-react";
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
    <div className="page flex flex-col gap-12 py-12 sm:py-16">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-8">
        <header className="flex flex-col items-center gap-3 text-center">
          <p className="eyebrow">Studio</p>
          <h1 className="font-serif text-display-sm tracking-display text-balance sm:text-display-md">
            Describe it. Get a working site.
          </h1>
          <p className="max-w-2xl text-md text-text-muted text-pretty">
            The first version is assembled by code from your own words in seconds. Then a model
            writes it block by block, free unless you pick your own, and every version is checked on
            the exact files it serves.
          </p>
        </header>

        <section aria-labelledby={labelId} className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <div ref={setPanelHost} className="relative">
              <DropOverlay active={drop.dragging}>
                <form
                  {...drop.handlers}
                  onSubmit={(event) => {
                    event.preventDefault();
                    submit();
                  }}
                  className="rounded-xl border border-border bg-surface shadow-sm transition-colors focus-within:border-accent"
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
                    className="block min-h-28 w-full resize-none bg-transparent px-4 pt-4 pb-2 text-base text-text outline-none placeholder:text-text-subtle disabled:cursor-not-allowed"
                  />
                  <SkillMenu matches={menu.matches} active={menu.active} onPick={menu.pick} />
                  <div className="flex flex-wrap items-center gap-2 px-3 pb-3">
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
                    <div className="ml-auto flex min-w-0 max-w-full items-center gap-2">
                      {models ? (
                        <div className="min-w-0 sm:max-w-56">
                          <ModelPicker
                            onError={setModelError}
                            {...(panelHost === null ? {} : { panelHost })}
                          />
                        </div>
                      ) : null}
                      <span className="hidden shrink-0 text-xs text-text-subtle tabular sm:inline">
                        {brief.length}/{STUDIO_LIMITS.briefChars}
                      </span>
                      <button
                        type="submit"
                        aria-disabled={!canSubmit}
                        className="btn btn-primary btn-sm"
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
            <p id={hintId} className="px-1 text-xs text-text-subtle text-pretty">
              {blocked && mode === "build"
                ? "New projects are paused"
                : files.busy
                  ? ATTACHMENT_UI_COPY.waiting
                  : `${MODE_COPY[mode].hint} Ctrl + Enter to ${MODE_COPY[mode].send.toLowerCase()}`}
              <span className="tabular sm:hidden">
                {" "}
                · {brief.length}/{STUDIO_LIMITS.briefChars}
              </span>
            </p>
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
          <div className="flex flex-wrap items-center justify-center gap-2">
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
          <p className="text-center text-xs text-text-subtle text-pretty">
            {STUDIO_COPY.outOfScope}
          </p>
          {agents ? (
            <div className="flex justify-center">
              <BuildAgentLink />
            </div>
          ) : null}
        </section>
      </div>

      <ProjectListSection loaded={loaded} now={now} onRetry={load} />
      {agents ? (
        <div className="mx-auto w-full max-w-3xl">
          <StudioAgentsSection />
        </div>
      ) : null}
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
      className="mx-auto flex w-full max-w-3xl flex-col gap-3"
    >
      <div className="flex items-baseline justify-between gap-4">
        <h2 id="studio-projects" className="font-serif text-xl tracking-heading">
          Your projects
        </h2>
        {loaded.kind === "ready" ? (
          <span className="text-xs text-text-subtle tabular">
            {loaded.list.allowance.projects.used} of {loaded.list.allowance.projects.limit}
          </span>
        ) : null}
      </div>
      {loaded.kind === "loading" ? (
        <ul aria-hidden="true" className="card divide-y divide-border">
          {[0, 1, 2].map((row) => (
            <li key={row} className="flex items-center gap-4 px-4 py-3">
              <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                <span className="skeleton h-4 w-48 max-w-full" />
                <span className="skeleton h-3 w-24" />
              </span>
              <span className="skeleton hidden h-3 w-20 sm:block" />
              <span className="skeleton hidden h-3 w-28 sm:block" />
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
        <div className="card flex flex-col items-center gap-3 px-4 py-8 text-center">
          <p className="max-w-md text-sm text-text-muted text-pretty">
            No projects yet. Describe one above: the first version appears in seconds, before any
            model is called.
          </p>
          <a href="#studio-brief" className="btn btn-secondary btn-sm">
            Describe a project
          </a>
        </div>
      ) : (
        <ul className="card divide-y divide-border overflow-hidden">
          {loaded.list.projects.map((project) => {
            const expiry = expiryLabel(project.expiresAt, now);
            return (
              <li key={project.id}>
                <Link
                  href={studioPath(project.id)}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-3 transition-colors hover:bg-surface-2 focus-visible:-outline-offset-2 sm:grid-cols-[minmax(0,1fr)_6rem_9rem_8rem_5.5rem]"
                >
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="truncate text-sm font-medium text-text">{project.name}</span>
                    <span className="truncate text-xs text-text-subtle">
                      {archetypeLabel(project.archetype)}
                    </span>
                  </span>
                  <span className="hidden text-xs text-text-muted tabular sm:block">
                    {project.versions} {project.versions === 1 ? "version" : "versions"}
                  </span>
                  <span className="hidden truncate text-xs text-text-muted sm:block">
                    Changed {relativeTime(project.updatedAt, now)}
                  </span>
                  <span className="hidden min-w-0 sm:block">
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
                  <span className="flex items-center justify-end">
                    {project.activeRunId === null ? null : (
                      <span className={badgeClass("accent")}>
                        <span
                          className="size-1.5 rounded-full bg-accent motion-safe:animate-pulse"
                          aria-hidden="true"
                        />
                        Building
                      </span>
                    )}
                  </span>
                  <span className="col-span-2 flex flex-wrap gap-x-3 text-xs text-text-subtle tabular sm:hidden">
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
        <p className="text-xs text-text-subtle text-pretty">{STUDIO_COPY.retention}</p>
      ) : null}
    </section>
  );
}
