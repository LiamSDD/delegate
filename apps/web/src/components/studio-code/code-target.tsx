"use client";

import { studioPath, type CodeTemplateId } from "@delegate/studio";
import { ChevronDown } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { codeClient, type CodeTemplateOption, type CodeUsage } from "@/lib/studio-code/client";
import { CODE_TEMPLATE_LABELS, CODE_TEMPLATE_NOTES } from "@/lib/studio-code/labels";
import { codePickFor, type BuildTarget, type CodePick } from "@/lib/studio-code/target";
import { cn } from "@/lib/utils";

import { Menu, MenuChoice } from "../studio/workbench-extras";

export type CodeOptions =
  | { kind: "loading" }
  | { kind: "off" }
  | { kind: "ready"; templates: CodeTemplateOption[]; usage: CodeUsage };

export const CODE_TARGET_COPY = {
  site: "Site",
  code: "Full app",
  siteHint: "Instant, from Delegate's checked building blocks.",
  codeHint:
    "A real codebase written by a model, then installed, type-checked, built and tested in a sandbox. Takes a few minutes.",
  suggest: "This needs more than a site can do.",
  suggestAction: "Build it as a full app",
  previewHere: "Previews here",
  previewServer: "Runs on a temporary sandbox address",
  previewNone: "Built and tested here; download it to run it",
} as const;

export function useCodeOptions(): CodeOptions {
  const [options, setOptions] = useState<CodeOptions>({ kind: "loading" });
  useEffect(() => {
    let live = true;
    void codeClient.usage().then((result) => {
      if (!live) return;
      setOptions(
        result.ok && (result.data.templates?.length ?? 0) > 0
          ? { kind: "ready", templates: result.data.templates ?? [], usage: result.data }
          : { kind: "off" },
      );
    });
    return () => {
      live = false;
    };
  }, []);
  return options;
}

export function pickReason(pick: CodePick): string {
  return pick.automatic && pick.reason.startsWith("mentions")
    ? `because it ${pick.reason}`
    : pick.reason;
}

function previewNote(option: CodeTemplateOption): string {
  return option.preview === "here"
    ? CODE_TARGET_COPY.previewHere
    : option.preview === "server"
      ? CODE_TARGET_COPY.previewServer
      : CODE_TARGET_COPY.previewNone;
}

export function BuildTargetSwitch({
  target,
  onTarget,
  disabled = false,
}: {
  target: BuildTarget;
  onTarget: (target: BuildTarget) => void;
  disabled?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label="What to build" className="segmented shrink-0">
      {(["site", "code"] as const).map((entry) => {
        const active = entry === target;
        return (
          <button
            key={entry}
            type="button"
            role="radio"
            aria-checked={active}
            data-state={active ? "active" : undefined}
            disabled={disabled}
            title={entry === "site" ? CODE_TARGET_COPY.siteHint : CODE_TARGET_COPY.codeHint}
            onClick={() => {
              onTarget(entry);
            }}
            className="tab h-6.5 px-2.5 text-xs disabled:cursor-not-allowed disabled:opacity-60"
          >
            {entry === "site" ? CODE_TARGET_COPY.site : CODE_TARGET_COPY.code}
          </button>
        );
      })}
    </div>
  );
}

export function CodeTemplateMenu({
  templates,
  pick,
  onChoose,
}: {
  templates: readonly CodeTemplateOption[];
  pick: CodePick;
  onChoose: (id: CodeTemplateId | null) => void;
}) {
  return (
    <Menu
      label="Code template"
      triggerTitle="Choose the template"
      align="start"
      side="top"
      panelClassName="w-80"
      triggerClassName="inline-flex h-6 min-w-0 items-center gap-1 rounded-md px-1.5 text-xs font-medium text-text transition-colors hover:bg-surface-2"
      trigger={
        <>
          <span className="truncate">{CODE_TEMPLATE_LABELS[pick.templateId]}</span>
          <ChevronDown className="size-3.5 shrink-0 text-text-subtle" aria-hidden="true" />
        </>
      }
    >
      <MenuChoice
        checked={pick.automatic}
        detail="Delegate picks from what you describe."
        onSelect={() => {
          onChoose(null);
        }}
      >
        Pick for me
      </MenuChoice>
      {templates.map((option) => (
        <MenuChoice
          key={option.id}
          checked={!pick.automatic && pick.templateId === option.id}
          detail={`${CODE_TEMPLATE_NOTES[option.id]} ${previewNote(option)}.`}
          onSelect={() => {
            onChoose(option.id);
          }}
        >
          {CODE_TEMPLATE_LABELS[option.id]}
        </MenuChoice>
      ))}
    </Menu>
  );
}

export function CodeTargetNote({
  options,
  pick,
  onChoose,
  full,
}: {
  options: Extract<CodeOptions, { kind: "ready" }>;
  pick: CodePick | null;
  onChoose: (id: CodeTemplateId | null) => void;
  full: { used: number; limit: number } | null;
}) {
  const option =
    pick === null ? undefined : options.templates.find((entry) => entry.id === pick.templateId);
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-lg border border-border bg-surface-2/60 px-3 py-2 text-xs text-text-muted animate-fade-in">
      <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
        <span>Template</span>
        {pick === null ? (
          <span className="text-text-subtle">chosen when you describe it</span>
        ) : (
          <>
            <CodeTemplateMenu templates={options.templates} pick={pick} onChoose={onChoose} />
            <span className="text-text-subtle">
              {pickReason(pick)}
              {option === undefined ? "" : ` · ${previewNote(option)}`}
            </span>
          </>
        )}
      </div>
      <p className="text-pretty">
        {full !== null
          ? `This workspace has ${String(full.used)} of ${String(full.limit)} code projects. Delete one from its Settings to start another.`
          : (options.usage.message ?? CODE_TARGET_COPY.codeHint)}
      </p>
    </div>
  );
}

export function BuildAsCodeButton({ brief, className }: { brief: string; className?: string }) {
  const options = useCodeOptions();
  const router = useRouter();
  const [state, setState] = useState<
    { kind: "idle" | "starting" } | { kind: "error"; message: string }
  >({ kind: "idle" });
  if (options.kind !== "ready" || brief.trim().length < 3) return null;
  const pick = codePickFor(brief, options.templates, null);
  if (pick === null) return null;
  const start = () => {
    setState({ kind: "starting" });
    void codeClient.create({ brief, templateId: pick.templateId }).then((result) => {
      if (result.ok) {
        router.push(studioPath(result.data.projectId));
        return;
      }
      setState({ kind: "error", message: result.error.message });
    });
  };
  return (
    <span className={cn("flex min-w-0 flex-col items-start gap-1.5", className)}>
      <button
        type="button"
        onClick={start}
        aria-disabled={state.kind === "starting"}
        className="btn btn-secondary btn-sm aria-disabled:pointer-events-none aria-disabled:opacity-60"
      >
        {state.kind === "starting"
          ? "Starting the code build…"
          : `Build this as code (${CODE_TEMPLATE_LABELS[pick.templateId]})`}
      </button>
      {state.kind === "error" ? (
        <span role="alert" className="text-xs text-danger text-pretty">
          {state.message}
        </span>
      ) : null}
    </span>
  );
}
