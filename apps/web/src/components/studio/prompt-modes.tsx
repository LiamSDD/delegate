"use client";

import {
  nextPromptMode,
  PLAN_LIMITS,
  StudioPlanSchema,
  slashQuery,
  STUDIO_PROMPT_MODES,
  type Skill,
  type StudioChatTurn,
  type StudioPlan,
  type StudioPromptMode,
} from "@delegate/studio";
import { Pencil, RefreshCw, RotateCcw, Trash2 } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";

import {
  readConversation,
  StoredChatEntrySchema,
  writeConversation,
} from "@/lib/studio/conversation-store";
import { relativeTime } from "@/lib/studio/labels";
import { settingsClient, streamChat } from "@/lib/studio/settings-client";
import { cn } from "@/lib/utils";

import { Markdown } from "./chat/markdown";
import {
  AssistantMessage,
  CopyAction,
  InlineError,
  MessageAction,
  ThinkingLine,
  UserMessage,
} from "./chat/messages";
import { badgeClass } from "./notice";

export const MODE_COPY: Record<StudioPromptMode, { label: string; hint: string; send: string }> = {
  build: { label: "Build", hint: "Makes a new, checked version.", send: "Build" },
  chat: {
    label: "Chat",
    hint: "Answers questions about the project. Changes nothing and spends no version.",
    send: "Ask",
  },
  plan: {
    label: "Plan",
    hint: "Writes a detailed plan first. Edit it, then approve it to build.",
    send: "Plan",
  },
};

export function usePromptModeShortcut(
  mode: StudioPromptMode,
  onMode: (mode: StudioPromptMode) => void,
): (event: KeyboardEvent<HTMLElement>) => boolean {
  return useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      if (!event.altKey || event.metaKey || event.ctrlKey) return false;
      if (event.code !== "KeyP" && event.key.toLowerCase() !== "p" && event.key !== "π")
        return false;
      event.preventDefault();
      onMode(nextPromptMode(mode));
      return true;
    },
    [mode, onMode],
  );
}

export function ModeSwitch({
  mode,
  onMode,
  disabled = false,
  size = "md",
  showHint = true,
}: {
  mode: StudioPromptMode;
  onMode: (mode: StudioPromptMode) => void;
  disabled?: boolean;
  size?: "sm" | "md";
  showHint?: boolean;
}) {
  const hintId = useId();
  return (
    <div className="flex min-w-0 items-center gap-2">
      <div
        role="radiogroup"
        aria-label="Prompt mode (Alt + P to switch)"
        aria-describedby={showHint ? hintId : undefined}
        title={MODE_COPY[mode].hint}
        className="segmented shrink-0"
      >
        {STUDIO_PROMPT_MODES.map((entry) => {
          const active = entry === mode;
          return (
            <button
              key={entry}
              type="button"
              role="radio"
              aria-checked={active}
              data-state={active ? "active" : undefined}
              disabled={disabled}
              onClick={() => {
                onMode(entry);
              }}
              className={cn(
                "tab text-xs disabled:cursor-not-allowed disabled:opacity-60",
                size === "sm" ? "h-5.5 px-2" : "h-6.5 px-2.5",
              )}
            >
              {MODE_COPY[entry].label}
            </button>
          );
        })}
      </div>
      {showHint ? (
        <span id={hintId} className="hidden min-w-0 truncate text-xs text-text-subtle @sm:inline">
          {MODE_COPY[mode].hint} <kbd className="kbd">Alt + P</kbd>
        </span>
      ) : null}
    </div>
  );
}

export function useWorkspaceSkills(): Skill[] {
  const [skills, setSkills] = useState<Skill[]>([]);
  useEffect(() => {
    let cancelled = false;
    void settingsClient.workspace().then((result) => {
      if (!cancelled && result.ok) setSkills(result.data.skills);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return skills;
}

export function useSkillMenu(
  value: string,
  onChange: (value: string) => void,
  inputRef: RefObject<HTMLTextAreaElement | null>,
  skills: readonly Skill[],
) {
  const [caret, setCaret] = useState(0);
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const query = slashQuery(value, caret);
  const matches = useMemo(
    () =>
      query === null || query === dismissed
        ? []
        : skills.filter((skill) => skill.name.startsWith(query)).slice(0, 6),
    [query, dismissed, skills],
  );
  const pick = (skill: Skill) => {
    if (query === null) return;
    const start = caret - query.length - 1;
    const next = `${value.slice(0, start)}/${skill.name} ${value.slice(caret)}`;
    onChange(next);
    const at = start + skill.name.length + 2;
    requestAnimationFrame(() => {
      inputRef.current?.setSelectionRange(at, at);
      setCaret(at);
    });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (matches.length === 0) return false;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const delta = event.key === "ArrowDown" ? 1 : -1;
      setActive((current) => (current + delta + matches.length) % matches.length);
      return true;
    }
    if (event.key === "Enter" || event.key === "Tab") {
      const skill = matches[Math.min(active, matches.length - 1)];
      if (skill === undefined) return false;
      event.preventDefault();
      pick(skill);
      return true;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      setDismissed(query);
      return true;
    }
    return false;
  };
  const track = (target: HTMLTextAreaElement) => {
    setCaret(target.selectionStart);
    setActive(0);
  };
  return { matches, active, pick, onKeyDown, track };
}

export function SkillMenu({
  matches,
  active,
  onPick,
}: {
  matches: readonly Skill[];
  active: number;
  onPick: (skill: Skill) => void;
}) {
  if (matches.length === 0) return null;
  return (
    <ul
      role="listbox"
      aria-label="Skills"
      className="popover mx-2 mb-2 flex animate-pop-in flex-col"
    >
      {matches.map((skill, index) => (
        <li key={skill.id} role="option" aria-selected={index === active}>
          <button
            type="button"
            onMouseDown={(event) => {
              event.preventDefault();
              onPick(skill);
            }}
            className={cn(
              "menu-item flex-col items-start gap-0.5",
              index === active ? "bg-surface-2" : "",
            )}
          >
            <span className="font-mono text-xs text-text">/{skill.name}</span>
            {skill.description === "" ? null : (
              <span className="line-clamp-1 text-xs text-text-subtle">{skill.description}</span>
            )}
          </button>
        </li>
      ))}
    </ul>
  );
}

export interface ChatEntry {
  id: string;
  question: string;
  answer: string;
  state: "streaming" | "done" | "refused";
  servedBy: string | null;
  skills: string[];
  stopped?: boolean | undefined;
}

function subscribeNever(): () => void {
  return () => undefined;
}

export function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribeNever,
    () => true,
    () => false,
  );
}

export function useStudioChat(projectId: string | null) {
  const [entries, setEntries] = useState<ChatEntry[]>([]);
  const hydrated = useHydrated();
  const [restoredFor, setRestoredFor] = useState<string | null>(null);
  const key = projectId ?? "home";
  const restored = restoredFor === key;
  if (hydrated && !restored) {
    setRestoredFor(key);
    setEntries(readConversation(projectId).chat);
  }
  const controller = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      controller.current?.abort();
    },
    [],
  );
  useEffect(() => {
    if (!restored) return;
    const settled = entries.flatMap((entry) => {
      const parsed = StoredChatEntrySchema.safeParse(entry);
      return parsed.success ? [parsed.data] : [];
    });
    writeConversation(projectId, (current) => ({ ...current, chat: settled }));
  }, [entries, projectId, restored]);
  const busy = entries.some((entry) => entry.state === "streaming");
  const ask = (question: string, versionId?: string) => {
    const id = `${String(Date.now())}-${String(entries.length)}`;
    const history: StudioChatTurn[] = entries
      .filter((entry) => entry.state === "done")
      .slice(-4)
      .flatMap((entry) => [
        { role: "visitor" as const, text: entry.question.slice(0, 2_000) },
        { role: "studio" as const, text: entry.answer.slice(0, 2_000) },
      ]);
    setEntries((current) => [
      ...current,
      { id, question, answer: "", state: "streaming", servedBy: null, skills: [] },
    ]);
    const abort = new AbortController();
    controller.current = abort;
    const update = (change: (entry: ChatEntry) => ChatEntry) => {
      setEntries((current) => current.map((entry) => (entry.id === id ? change(entry) : entry)));
    };
    void streamChat(
      projectId,
      { question, history, ...(versionId === undefined ? {} : { versionId }) },
      (event) => {
        if (event.type === "delta")
          update((entry) => ({ ...entry, answer: entry.answer + event.text }));
        else if (event.type === "done")
          update((entry) => ({
            ...entry,
            answer: event.answer,
            state: "done",
            servedBy: event.servedBy.model,
            skills: event.skills,
          }));
        else update((entry) => ({ ...entry, answer: event.message, state: "refused" }));
      },
      abort.signal,
    ).then(() => {
      update((entry) =>
        entry.state === "streaming"
          ? {
              ...entry,
              state: entry.answer === "" ? "refused" : "done",
              answer: entry.answer === "" ? "The answer stopped before it began." : entry.answer,
            }
          : entry,
      );
    });
  };
  const clear = () => {
    setEntries((current) => current.filter((entry) => entry.state === "streaming"));
  };
  const stop = () => {
    controller.current?.abort();
    setEntries((current) =>
      current.map((entry) =>
        entry.state === "streaming"
          ? {
              ...entry,
              state: entry.answer === "" ? "refused" : "done",
              stopped: true,
            }
          : entry,
      ),
    );
  };
  return { entries, ask, busy, clear, stop };
}

export function chatTime(entry: Pick<ChatEntry, "id">): number {
  const stamp = Number(entry.id.split("-")[0]);
  return Number.isFinite(stamp) ? stamp : Number.MAX_SAFE_INTEGER;
}

function chatMeta(entry: ChatEntry): string {
  const parts = [
    entry.stopped === true ? "Stopped" : "Chat, no version made",
    ...entry.skills.map((skill) => `/${skill}`),
  ];
  if (entry.servedBy !== null) parts.push(entry.servedBy);
  return parts.join(" · ");
}

export function ChatTurn({
  entry,
  now,
  onRetry,
  onEdit,
}: {
  entry: ChatEntry;
  now?: number;
  onRetry?: (question: string) => void;
  onEdit?: (text: string) => void;
}) {
  const streaming = entry.state === "streaming";
  const at = chatTime(entry);
  const known = at !== Number.MAX_SAFE_INTEGER;
  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      <UserMessage
        text={entry.question}
        time={known && now !== undefined ? relativeTime(new Date(at).toISOString(), now) : null}
        {...(known ? { timeTitle: new Date(at).toLocaleString() } : {})}
        actions={
          onEdit === undefined ? undefined : (
            <MessageAction
              label="Edit and ask again"
              onClick={() => {
                onEdit(entry.question);
              }}
            >
              <Pencil aria-hidden="true" />
            </MessageAction>
          )
        }
      />
      <AssistantMessage
        busy={streaming}
        meta={streaming ? (entry.answer === "" ? undefined : "Writing…") : chatMeta(entry)}
        actions={
          streaming ? undefined : (
            <>
              {entry.state === "done" ? (
                <CopyAction text={entry.answer} label="Copy answer" />
              ) : null}
              {onRetry === undefined ? null : (
                <MessageAction
                  label="Ask again"
                  onClick={() => {
                    onRetry(entry.question);
                  }}
                >
                  <RotateCcw aria-hidden="true" />
                </MessageAction>
              )}
            </>
          )
        }
      >
        {entry.stopped === true && entry.answer === "" ? (
          <p className="text-sm text-text-muted">You stopped this answer.</p>
        ) : entry.state === "refused" ? (
          <InlineError tone="neutral" title="No answer this time">
            {entry.answer}
          </InlineError>
        ) : streaming && entry.answer === "" ? (
          <ThinkingLine>Thinking…</ThinkingLine>
        ) : (
          <Markdown text={entry.answer} />
        )}
      </AssistantMessage>
    </div>
  );
}

export function ChatTurns({
  entries,
  now,
  onRetry,
  onEdit,
}: {
  entries: readonly ChatEntry[];
  now?: number;
  onRetry?: (question: string) => void;
  onEdit?: (text: string) => void;
}) {
  if (entries.length === 0) return null;
  return (
    <ol className="flex flex-col gap-7" aria-label="Chat about this project">
      {entries.map((entry) => (
        <li key={entry.id}>
          <ChatTurn
            entry={entry}
            {...(now === undefined ? {} : { now })}
            {...(onRetry === undefined ? {} : { onRetry })}
            {...(onEdit === undefined ? {} : { onEdit })}
          />
        </li>
      ))}
    </ol>
  );
}

export type PlanState =
  | { kind: "idle" }
  | { kind: "drafting"; request: string }
  | { kind: "ready"; request: string; plan: StudioPlan; servedBy: string; skills: string[] }
  | { kind: "failed"; request: string; message: string };

export function useStudioPlan(projectId: string | null) {
  const [state, setState] = useState<PlanState>({ kind: "idle" });
  const hydrated = useHydrated();
  const [restoredFor, setRestoredFor] = useState<string | null>(null);
  const key = projectId ?? "home";
  const restored = restoredFor === key;
  if (hydrated && !restored) {
    setRestoredFor(key);
    setState(readConversation(projectId).plan);
  }
  useEffect(() => {
    if (!restored || state.kind === "drafting") return;
    writeConversation(projectId, (current) => ({ ...current, plan: state }));
  }, [state, projectId, restored]);
  const draft = (text: string) => {
    setState({ kind: "drafting", request: text });
    void settingsClient.plan(projectId, text).then((result) => {
      setState(
        result.ok
          ? {
              kind: "ready",
              request: text,
              plan: result.data.plan,
              servedBy: result.data.servedBy.model,
              skills: result.data.skills,
            }
          : { kind: "failed", request: text, message: result.message },
      );
    });
  };
  const edit = (plan: StudioPlan) => {
    setState((current) => (current.kind === "ready" ? { ...current, plan } : current));
  };
  const discard = () => {
    setState({ kind: "idle" });
  };
  return { state, draft, edit, discard };
}

function lines(text: string, max: number, chars: number): string[] {
  return text
    .split("\n")
    .map((line) => line.trim().slice(0, chars))
    .filter((line) => line !== "")
    .slice(0, max);
}

export function PlanCard({
  state,
  onEdit,
  onApprove,
  onDiscard,
  onRetry,
  approving,
  approveDisabled,
  approveLabel,
}: {
  state: PlanState;
  onEdit: (plan: StudioPlan) => void;
  onApprove: (plan: StudioPlan, request: string) => void;
  onDiscard: () => void;
  onRetry: (request: string) => void;
  approving: boolean;
  approveDisabled?: string | null;
  approveLabel: string;
}) {
  const [editing, setEditing] = useState(false);
  if (state.kind === "idle") return null;
  if (state.kind === "drafting")
    return (
      <div className="flex min-w-0 flex-col gap-2.5">
        <UserMessage text={state.request} />
        <ThinkingLine>Writing a plan…</ThinkingLine>
      </div>
    );
  if (state.kind === "failed")
    return (
      <div className="flex min-w-0 flex-col gap-2.5">
        <UserMessage text={state.request} />
        <InlineError
          title="The plan could not be written"
          actions={
            <>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  onRetry(state.request);
                }}
              >
                Try again
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={onDiscard}>
                Dismiss
              </button>
            </>
          }
        >
          {state.message}
        </InlineError>
      </div>
    );
  const plan = state.plan;
  const valid = StudioPlanSchema.safeParse(plan).success;
  const blocked =
    approveDisabled ?? (valid ? null : "Give every page a title, a purpose and a section.");
  const setPage = (index: number, change: Partial<StudioPlan["pages"][number]>) => {
    onEdit({
      ...plan,
      pages: plan.pages.map((page, at) => (at === index ? { ...page, ...change } : page)),
    });
  };
  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      <UserMessage text={state.request} />
      <section
        aria-label="Plan"
        className="@container flex min-w-0 animate-fade-in flex-col gap-4 rounded-xl border border-border bg-surface p-4"
      >
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className={badgeClass("accent")}>Plan</span>
          <span className="text-xs text-text-subtle">Nothing is built until you approve it</span>
          <span className="min-w-0 truncate text-xs text-text-subtle @md:ml-auto">
            {state.servedBy}
          </span>
        </div>
        {editing ? (
          <div key="editing" className="flex animate-fade-in flex-col gap-3">
            <label className="flex flex-col gap-1.5">
              <span className="field-label">Title</span>
              <input
                className="field"
                value={plan.title}
                maxLength={80}
                onChange={(event) => {
                  onEdit({ ...plan, title: event.target.value });
                }}
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="field-label">Summary</span>
              <textarea
                className="field field-area"
                rows={3}
                value={plan.summary}
                maxLength={PLAN_LIMITS.summaryChars}
                onChange={(event) => {
                  onEdit({ ...plan, summary: event.target.value });
                }}
              />
            </label>
            {plan.pages.map((page, index) => (
              <fieldset key={index} className="card-muted flex min-w-0 flex-col gap-2 p-3">
                <legend className="px-1 text-xs font-medium text-text-muted">
                  Page {index + 1}
                </legend>
                <div className="flex min-w-0 items-center gap-2">
                  <input
                    aria-label={`Page ${String(index + 1)} title`}
                    className="field"
                    value={page.title}
                    maxLength={60}
                    onChange={(event) => {
                      setPage(index, { title: event.target.value });
                    }}
                  />
                  <button
                    type="button"
                    aria-label={`Remove page ${page.title}`}
                    disabled={plan.pages.length === 1}
                    onClick={() => {
                      onEdit({ ...plan, pages: plan.pages.filter((_, at) => at !== index) });
                    }}
                    className="btn btn-ghost btn-icon"
                  >
                    <Trash2 className="size-4" aria-hidden="true" />
                  </button>
                </div>
                <input
                  aria-label={`Purpose of ${page.title}`}
                  className="field"
                  value={page.purpose}
                  maxLength={PLAN_LIMITS.textChars}
                  onChange={(event) => {
                    setPage(index, { purpose: event.target.value });
                  }}
                />
                <textarea
                  aria-label={`Sections of ${page.title}, one per line`}
                  className="field field-area"
                  rows={Math.min(6, page.sections.length + 1)}
                  defaultValue={page.sections.join("\n")}
                  onBlur={(event) => {
                    const sections = lines(
                      event.target.value,
                      PLAN_LIMITS.sections,
                      PLAN_LIMITS.textChars,
                    );
                    if (sections.length > 0) setPage(index, { sections });
                  }}
                />
              </fieldset>
            ))}
            {plan.pages.length < PLAN_LIMITS.pages ? (
              <button
                type="button"
                className="btn btn-secondary btn-sm self-start"
                onClick={() => {
                  onEdit({
                    ...plan,
                    pages: [
                      ...plan.pages,
                      { title: "New page", purpose: "What this page is for.", sections: ["Hero"] },
                    ],
                  });
                }}
              >
                Add a page
              </button>
            ) : null}
            <label className="flex flex-col gap-1.5">
              <span className="field-label">Build steps, one per line</span>
              <textarea
                className="field field-area"
                rows={Math.min(8, plan.steps.length + 1)}
                defaultValue={plan.steps.join("\n")}
                onBlur={(event) => {
                  const steps = lines(event.target.value, PLAN_LIMITS.steps, PLAN_LIMITS.textChars);
                  if (steps.length > 0) onEdit({ ...plan, steps });
                }}
              />
            </label>
          </div>
        ) : (
          <div key="summary" className="flex min-w-0 animate-fade-in flex-col gap-4 text-sm">
            <div className="flex flex-col gap-1">
              <h3 className="title-card text-base break-words">{plan.title}</h3>
              <p className="break-words text-text-muted text-pretty">{plan.summary}</p>
            </div>
            <PlanList title="Pages">
              {plan.pages.map((page, index) => (
                <li key={index}>
                  <span className="font-medium text-text">{page.title}</span>
                  <span className="text-text-muted"> · {page.purpose}</span>
                  <ul className="mt-1 ml-4 flex list-disc flex-col gap-0.5 text-xs text-text-muted marker:text-text-subtle">
                    {page.sections.map((section, at) => (
                      <li key={at}>{section}</li>
                    ))}
                  </ul>
                </li>
              ))}
            </PlanList>
            {plan.data.length === 0 ? null : (
              <PlanList title="Data">
                {plan.data.map((entry, index) => (
                  <li key={index}>
                    <span className="font-medium text-text">{entry.name}</span>
                    <span className="text-text-muted"> · {entry.fields.join(", ")}</span>
                  </li>
                ))}
              </PlanList>
            )}
            {plan.integrations.length === 0 ? null : (
              <PlanList title="Integrations">
                {plan.integrations.map((entry, index) => (
                  <li key={index}>
                    <span className="font-medium text-text">{entry.name}</span>
                    <span className="text-text-muted"> · {entry.purpose}</span>
                  </li>
                ))}
              </PlanList>
            )}
            <PlanList title="Steps" ordered>
              {plan.steps.map((step, index) => (
                <li key={index} className="text-text-muted">
                  {step}
                </li>
              ))}
            </PlanList>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={approving || blocked !== null}
            onClick={() => {
              onApprove(plan, state.request);
            }}
          >
            {approving ? (
              <RefreshCw className="size-3.5 motion-safe:animate-spin" aria-hidden="true" />
            ) : null}
            {approveLabel}
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => {
              setEditing((current) => !current);
            }}
          >
            {editing ? "Done editing" : "Edit"}
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onDiscard}>
            Discard
          </button>
          {blocked === null ? null : (
            <span className="basis-full text-xs text-text-muted text-pretty @lg:basis-auto">
              {blocked}
            </span>
          )}
        </div>
      </section>
    </div>
  );
}

function PlanList({
  title,
  ordered = false,
  children,
}: {
  title: string;
  ordered?: boolean;
  children: ReactNode;
}) {
  const List = ordered ? "ol" : "ul";
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <h4 className="text-xs font-medium text-text-muted">{title}</h4>
      <List
        className={cn(
          "flex flex-col gap-1.5 break-words",
          ordered ? "ml-4 list-decimal marker:text-text-subtle" : "",
        )}
      >
        {children}
      </List>
    </div>
  );
}
