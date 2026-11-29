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
import { Hammer, ListChecks, MessageSquare, Plus, RefreshCw, Trash2, X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";

import { settingsClient, streamChat } from "@/lib/studio/settings-client";
import { cn } from "@/lib/utils";

import { actionButton, Chip, primaryButton } from "../run/primitives";
import { StudioNotice } from "./notice";

export const MODE_COPY: Record<
  StudioPromptMode,
  { label: string; hint: string; send: string; icon: typeof Hammer }
> = {
  build: { label: "Build", hint: "Makes a new, checked version.", send: "Build", icon: Hammer },
  chat: {
    label: "Chat",
    hint: "Answers questions about the project. Changes nothing and spends no version.",
    send: "Ask",
    icon: MessageSquare,
  },
  plan: {
    label: "Plan",
    hint: "Writes a detailed plan first. Edit it, then approve it to build.",
    send: "Plan",
    icon: ListChecks,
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
        className="inline-flex shrink-0 rounded-md border border-border bg-surface-2/60 p-0.5"
      >
        {STUDIO_PROMPT_MODES.map((entry) => {
          const Icon = MODE_COPY[entry].icon;
          const active = entry === mode;
          return (
            <button
              key={entry}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={disabled}
              onClick={() => {
                onMode(entry);
              }}
              className={cn(
                "inline-flex items-center gap-1 rounded px-2 font-medium transition-colors disabled:opacity-60",
                size === "sm" ? "h-6 text-2xs" : "h-7 text-xs",
                active ? "bg-surface text-text shadow-sm" : "text-text-muted hover:text-text",
              )}
            >
              <Icon className="size-3" aria-hidden="true" />
              {MODE_COPY[entry].label}
            </button>
          );
        })}
      </div>
      {showHint ? (
        <span id={hintId} className="hidden truncate text-2xs text-text-subtle sm:inline">
          {MODE_COPY[mode].hint} <span className="font-mono">Alt + P</span>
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
      className="mx-2 mb-2 flex flex-col overflow-hidden rounded-md border border-border bg-surface shadow-md"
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
              "flex w-full flex-col items-start gap-0.5 px-3 py-1.5 text-left",
              index === active ? "bg-surface-2" : "hover:bg-surface-2/60",
            )}
          >
            <span className="font-mono text-xs text-text">/{skill.name}</span>
            {skill.description === "" ? null : (
              <span className="line-clamp-1 text-2xs text-text-muted">{skill.description}</span>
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
}

export function useStudioChat(projectId: string | null) {
  const [entries, setEntries] = useState<ChatEntry[]>([]);
  const controller = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      controller.current?.abort();
    },
    [],
  );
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
  return { entries, ask, busy, clear };
}

export function ChatTurns({ entries }: { entries: readonly ChatEntry[] }) {
  if (entries.length === 0) return null;
  return (
    <ol className="flex flex-col gap-3" aria-label="Chat about this project">
      {entries.map((entry) => (
        <li key={entry.id} className="flex flex-col gap-2">
          <p className="ml-6 self-end rounded-lg rounded-br-sm bg-surface-2 px-3 py-2 text-sm text-text text-pretty">
            {entry.question}
          </p>
          <div
            className="flex flex-col gap-1.5 rounded-lg border border-dashed border-border bg-surface px-3 py-2.5"
            aria-live={entry.state === "streaming" ? "polite" : undefined}
            aria-busy={entry.state === "streaming"}
          >
            <div className="flex flex-wrap items-center gap-1.5">
              <Chip>
                <MessageSquare className="size-3" aria-hidden="true" />
                Chat
              </Chip>
              <span className="text-2xs text-text-subtle">No version made</span>
              {entry.skills.map((skill) => (
                <Chip key={skill}>/{skill}</Chip>
              ))}
            </div>
            <p
              className={cn(
                "text-sm whitespace-pre-wrap text-pretty",
                entry.state === "refused" ? "text-text-muted" : "text-text",
              )}
            >
              {entry.state === "streaming" && entry.answer === "" ? (
                <span className="text-text-muted">Waiting for a model to answer…</span>
              ) : (
                entry.answer
              )}
              {entry.state === "streaming" ? (
                <span
                  className="ml-0.5 inline-block h-3.5 w-1.5 translate-y-0.5 bg-accent motion-safe:animate-pulse"
                  aria-hidden="true"
                />
              ) : null}
            </p>
            {entry.servedBy === null ? null : (
              <span className="font-mono text-2xs text-text-subtle">{entry.servedBy}</span>
            )}
          </div>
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

const field =
  "w-full rounded-md border border-border bg-surface px-2 py-1.5 text-sm text-text outline-none focus:border-accent focus:shadow-[0_0_0_3px_var(--accent-soft)]";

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
      <div
        role="status"
        className="flex items-center gap-2 rounded-lg border border-border bg-surface px-3 py-3 text-sm text-text-muted"
      >
        <RefreshCw className="size-3.5 motion-safe:animate-spin" aria-hidden="true" />
        Writing a plan for “{state.request.slice(0, 80)}”…
      </div>
    );
  if (state.kind === "failed")
    return (
      <StudioNotice
        role="alert"
        tone="warning"
        title="No plan this time"
        action={
          <>
            <button
              type="button"
              className={actionButton}
              onClick={() => {
                onRetry(state.request);
              }}
            >
              <RefreshCw className="size-3.5" aria-hidden="true" />
              Try again
            </button>
            <button type="button" className={actionButton} onClick={onDiscard}>
              Dismiss
            </button>
          </>
        }
      >
        {state.message}
      </StudioNotice>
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
    <section
      aria-label="Plan"
      className="flex flex-col gap-3 rounded-lg border border-accent/50 bg-surface px-3 py-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Chip tone="accent">
          <ListChecks className="size-3" aria-hidden="true" />
          Plan
        </Chip>
        <span className="text-2xs text-text-subtle">Nothing is built until you approve it</span>
        <span className="ml-auto font-mono text-2xs text-text-subtle">{state.servedBy}</span>
      </div>
      {editing ? (
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-xs text-text-muted">
            Title
            <input
              className={field}
              value={plan.title}
              maxLength={80}
              onChange={(event) => {
                onEdit({ ...plan, title: event.target.value });
              }}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-text-muted">
            Summary
            <textarea
              className={cn(field, "resize-y")}
              rows={3}
              value={plan.summary}
              maxLength={PLAN_LIMITS.summaryChars}
              onChange={(event) => {
                onEdit({ ...plan, summary: event.target.value });
              }}
            />
          </label>
          {plan.pages.map((page, index) => (
            <fieldset
              key={index}
              className="flex flex-col gap-2 rounded-md border border-border p-2"
            >
              <legend className="px-1 text-2xs text-text-subtle">Page {index + 1}</legend>
              <div className="flex items-center gap-2">
                <input
                  aria-label={`Page ${String(index + 1)} title`}
                  className={field}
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
                  className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-text-muted hover:bg-surface-2 disabled:opacity-40"
                >
                  <Trash2 className="size-3.5" aria-hidden="true" />
                </button>
              </div>
              <input
                aria-label={`Purpose of ${page.title}`}
                className={field}
                value={page.purpose}
                maxLength={PLAN_LIMITS.textChars}
                onChange={(event) => {
                  setPage(index, { purpose: event.target.value });
                }}
              />
              <textarea
                aria-label={`Sections of ${page.title}, one per line`}
                className={cn(field, "resize-y font-mono text-xs")}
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
              className={cn(actionButton, "self-start")}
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
              <Plus className="size-3.5" aria-hidden="true" />
              Add a page
            </button>
          ) : null}
          <label className="flex flex-col gap-1 text-xs text-text-muted">
            Build steps, one per line
            <textarea
              className={cn(field, "resize-y")}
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
        <div className="flex flex-col gap-3 text-sm">
          <div>
            <h3 className="font-medium text-text">{plan.title}</h3>
            <p className="text-text-muted text-pretty">{plan.summary}</p>
          </div>
          <PlanList title="Pages">
            {plan.pages.map((page, index) => (
              <li key={index}>
                <span className="font-medium text-text">{page.title}</span>
                <span className="text-text-muted"> · {page.purpose}</span>
                <ul className="mt-1 ml-3 list-disc text-xs text-text-muted marker:text-text-subtle">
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
          className={primaryButton}
          disabled={approving || blocked !== null}
          onClick={() => {
            onApprove(plan, state.request);
          }}
        >
          {approving ? (
            <RefreshCw className="size-3.5 motion-safe:animate-spin" aria-hidden="true" />
          ) : (
            <Hammer className="size-3.5" aria-hidden="true" />
          )}
          {approveLabel}
        </button>
        <button
          type="button"
          className={actionButton}
          onClick={() => {
            setEditing((current) => !current);
          }}
        >
          {editing ? "Done editing" : "Edit"}
        </button>
        <button type="button" className={actionButton} onClick={onDiscard}>
          <X className="size-3.5" aria-hidden="true" />
          Discard
        </button>
        {blocked === null ? null : <span className="text-xs text-text-muted">{blocked}</span>}
      </div>
    </section>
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
    <div className="flex flex-col gap-1">
      <h4 className="font-mono text-2xs tracking-label text-text-subtle uppercase">{title}</h4>
      <List className={cn("flex flex-col gap-1.5", ordered ? "ml-4 list-decimal" : "")}>
        {children}
      </List>
    </div>
  );
}
