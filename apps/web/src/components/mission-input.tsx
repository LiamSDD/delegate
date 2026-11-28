"use client";

import { studioPath } from "@delegate/studio";
import { CornerDownLeft, LayoutTemplate } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import Form from "next/form";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";

import { MISSION_INPUT_ID } from "@/components/command-palette";
import { KindGlyph } from "@/components/kind-glyph";
import { ModelPicker } from "@/components/model-picker/model-picker";
import { isByokEnabled, isStudioEnabled } from "@/flags";
import { awaitsRepo, detectMission, MAX_INPUT_LENGTH } from "@/lib/detect-mission";
import {
  type CompanyMission,
  runLabelFor,
  runRequestFor,
  startStudioBuild,
} from "@/lib/run-request";
import { AUTO_APPROVE_COOKIE, writeClientCookie } from "@/lib/runs/preferences";
import { startRun } from "@/lib/runs/start-run";
import { cn } from "@/lib/utils";

export interface ExampleTarget {
  label: string;
  value: string;
}

export function MissionInput({
  examples,
  initialAutoApprove = false,
  studio = isStudioEnabled({}),
  models = isByokEnabled({}),
}: {
  examples: readonly ExampleTarget[];
  initialAutoApprove?: boolean;
  studio?: boolean;
  models?: boolean;
}) {
  const [value, setValue] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const statusId = useId();
  const labelId = useId();
  const [asGoal, setAsGoal] = useState(false);
  const offered = detectMission(value, { studio });
  const detected = offered?.kind === "build" && asGoal ? detectMission(value) : offered;
  const router = useRouter();
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [mission, setMission] = useState<CompanyMission>("automation-audit");
  const [department, setDepartment] = useState("");
  const [autoApprove, setAutoApprove] = useState(initialAutoApprove);
  const [autopilot, setAutopilot] = useState(false);
  const [panelHost, setPanelHost] = useState<HTMLDivElement | null>(null);
  const departmentId = useId();
  const autoId = useId();
  const autopilotId = useId();
  const autopilotHintId = useId();
  const goal = detected?.kind === "goal";
  const awaitingRepo = detected === null && awaitsRepo(value);
  const repoLike = detected?.kind === "repo" || awaitingRepo;

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("focus") !== "mission") return;
    inputRef.current?.focus();
    window.history.replaceState(window.history.state, "", window.location.pathname);
  }, []);

  return (
    <div className="flex flex-col gap-4">
      <div ref={setPanelHost} className="relative">
        <Form
          action="/runs/new"
          onSubmit={(event) => {
            if (detected === null) {
              event.preventDefault();
              inputRef.current?.focus();
              return;
            }
            event.preventDefault();
            if (starting) return;
            setStarting(true);
            setStartError(null);
            if (detected.kind === "build") {
              void startStudioBuild(detected).then((result) => {
                if (result.ok) {
                  router.push(studioPath(result.projectId));
                  return;
                }
                setStarting(false);
                setStartError(result.message);
                inputRef.current?.focus();
              });
              return;
            }
            void startRun(
              runRequestFor(detected, {
                companyMission: mission,
                department,
                rawInput: value,
                autopilot: goal && autopilot,
              }),
            ).then((result) => {
              if (result.ok) {
                router.push(`/runs/${result.runId}`);
                return;
              }
              setStarting(false);
              setStartError(result.message);
              inputRef.current?.focus();
            });
          }}
          className="group rounded-xl border border-border-strong bg-surface shadow-md transition-[border-color,box-shadow] focus-within:border-accent focus-within:shadow-[0_0_0_3px_var(--accent-soft),var(--elevation-md)]"
        >
          <label id={labelId} htmlFor={MISSION_INPUT_ID} className="sr-only">
            Company URL, GitHub repo or goal
          </label>
          <input
            ref={inputRef}
            id={MISSION_INPUT_ID}
            name="q"
            value={value}
            onChange={(event) => {
              setValue(event.target.value);
              setStartError(null);
            }}
            maxLength={MAX_INPUT_LENGTH}
            placeholder={
              studio
                ? "A company URL, a GitHub repo, a goal, or a site to build"
                : "A company URL, a GitHub repo, or a goal"
            }
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="go"
            aria-describedby={statusId}
            className="h-16 w-full rounded-t-xl bg-transparent px-5 text-lg text-text outline-none placeholder:text-text-subtle focus-visible:outline-none sm:text-xl"
          />
          <div
            className={cn(
              "flex items-center gap-3 border-t border-border pr-2 pl-5",
              models ? "min-h-12 flex-wrap gap-y-1 py-2 sm:h-12 sm:flex-nowrap sm:py-0" : "h-12",
            )}
          >
            <div
              id={statusId}
              aria-live="polite"
              className={cn("min-w-0 flex-1 text-sm", models ? "basis-full sm:basis-auto" : null)}
            >
              <AnimatePresence mode="popLayout" initial={false}>
                {startError !== null ? (
                  <motion.span
                    key="error"
                    role="alert"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.14 }}
                    className="block truncate text-danger"
                    title={startError}
                  >
                    {startError}
                  </motion.span>
                ) : awaitingRepo ? (
                  <motion.span
                    key="awaiting-repo"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.14 }}
                    className="flex min-w-0 items-center gap-2 text-text-subtle"
                  >
                    <span className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md border border-dashed border-border-strong px-2 text-xs font-medium text-text-muted">
                      <KindGlyph kind="repo" />
                      Repo X-ray
                    </span>
                    <span className="truncate font-mono text-xs">
                      <span className="sr-only sm:not-sr-only">keep typing </span>owner/repo
                    </span>
                  </motion.span>
                ) : detected === null ? (
                  <motion.span
                    key="idle"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.14 }}
                    className="flex items-center gap-2 truncate text-text-subtle"
                  >
                    <span className="hidden sm:inline">Detects</span>
                    <span className="font-mono text-xs">company URL</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-xs">github.com/owner/repo</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-xs">a goal</span>
                    {studio ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-xs">a site to build</span>
                      </>
                    ) : null}
                  </motion.span>
                ) : (
                  <motion.span
                    key={detected.kind}
                    initial={{ opacity: 0, y: 3 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -3 }}
                    transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                    className="flex min-w-0 items-center gap-2"
                  >
                    <span className="sr-only">Detected mission:</span>
                    <span className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md border border-border bg-surface-2 px-2 text-xs font-medium text-text">
                      {detected.kind === "build" ? (
                        <LayoutTemplate
                          className="size-3.5"
                          strokeWidth={1.75}
                          aria-hidden="true"
                        />
                      ) : (
                        <KindGlyph kind={detected.kind} />
                      )}
                      {detected.label}
                    </span>
                    {detected.kind === "goal" || detected.kind === "build" ? null : (
                      <span className="truncate font-mono text-xs text-text-muted">
                        {detected.target}
                      </span>
                    )}
                  </motion.span>
                )}
              </AnimatePresence>
            </div>
            {models ? (
              <div className="-ml-2 min-w-0 flex-1 sm:ml-0 sm:max-w-64 sm:flex-none">
                <ModelPicker
                  onError={setStartError}
                  {...(panelHost === null ? {} : { panelHost })}
                />
              </div>
            ) : null}
            <button
              type="submit"
              aria-disabled={detected === null || starting}
              className={cn(
                "inline-flex h-8 shrink-0 items-center gap-2 rounded-md px-3 text-sm font-medium transition-colors",
                detected === null || starting
                  ? "cursor-not-allowed bg-surface-2 text-text-subtle"
                  : "bg-accent text-accent-fg hover:bg-accent/90",
              )}
            >
              {starting
                ? "Starting…"
                : awaitingRepo
                  ? "Run Repo X-ray"
                  : runLabelFor(detected, {
                      companyMission: mission,
                      autopilot: goal && autopilot,
                    })}
              <CornerDownLeft className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        </Form>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        {offered?.kind === "build" ? (
          <div
            role="radiogroup"
            aria-label="Build in Studio or run as a goal"
            className="flex rounded-lg border border-border bg-surface-2 p-0.5"
          >
            {(
              [
                [false, "Build in Studio"],
                [true, "Run as a goal"],
              ] as const
            ).map(([choice, label]) => (
              <button
                key={label}
                type="button"
                role="radio"
                aria-checked={asGoal === choice}
                onClick={() => {
                  setAsGoal(choice);
                }}
                className={cn(
                  "h-7 rounded-md px-2.5 text-xs font-medium transition-colors",
                  asGoal === choice
                    ? "bg-surface text-text shadow-sm"
                    : "text-text-muted hover:text-text",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        ) : null}
        <div
          role="radiogroup"
          aria-label="Mission for a company URL"
          hidden={repoLike || detected?.kind === "build"}
          className="flex rounded-lg border border-border bg-surface-2 p-0.5"
        >
          {(
            [
              ["automation-audit", "Automation Audit"],
              ["company-xray", "X-ray"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={mission === id}
              onClick={() => {
                setMission(id);
              }}
              className={cn(
                "h-7 rounded-md px-2.5 text-xs font-medium transition-colors",
                mission === id
                  ? "bg-surface text-text shadow-sm"
                  : "text-text-muted hover:text-text",
              )}
            >
              {label}
            </button>
          ))}
        </div>
        {mission === "automation-audit" && !repoLike && detected?.kind !== "build" ? (
          <div className="flex items-center gap-2">
            <label htmlFor={departmentId} className="text-xs text-text-muted">
              Department
            </label>
            <input
              id={departmentId}
              value={department}
              maxLength={120}
              onChange={(event) => {
                setDepartment(event.target.value);
              }}
              placeholder="any"
              className="h-7 w-36 rounded-md border border-border bg-surface px-2 text-xs text-text placeholder:text-text-subtle focus:border-accent focus:outline-none"
            />
          </div>
        ) : null}
        {goal ? (
          <label
            htmlFor={autopilotId}
            className="flex cursor-pointer items-center gap-2 text-xs text-text-muted"
          >
            <input
              id={autopilotId}
              type="checkbox"
              checked={autopilot}
              aria-describedby={autopilotHintId}
              onChange={(event) => {
                setAutopilot(event.target.checked);
              }}
              className="peer sr-only"
            />
            <span
              aria-hidden="true"
              className="relative h-4 w-7 rounded-full bg-border-strong transition-colors peer-checked:bg-accent peer-focus-visible:ring-2 peer-focus-visible:ring-focus after:absolute after:top-0.5 after:left-0.5 after:size-3 after:rounded-full after:bg-surface after:shadow-sm after:transition-transform peer-checked:after:translate-x-3"
            />
            Autopilot
            <span id={autopilotHintId} className="hidden text-text-subtle sm:inline">
              brief, then up to 3 follow-up missions; each keeps its approvals
            </span>
          </label>
        ) : null}
        <label
          htmlFor={autoId}
          className="ml-auto flex cursor-pointer items-center gap-2 text-xs text-text-muted"
        >
          <input
            id={autoId}
            type="checkbox"
            checked={autoApprove}
            onChange={(event) => {
              setAutoApprove(event.target.checked);
              writeClientCookie(AUTO_APPROVE_COOKIE, event.target.checked ? "1" : "0");
            }}
            className="peer sr-only"
          />
          <span
            aria-hidden="true"
            className="relative h-4 w-7 rounded-full bg-border-strong transition-colors peer-checked:bg-accent peer-focus-visible:ring-2 peer-focus-visible:ring-focus after:absolute after:top-0.5 after:left-0.5 after:size-3 after:rounded-full after:bg-surface after:shadow-sm after:transition-transform peer-checked:after:translate-x-3"
          />
          Auto-approve plans
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-x-1 gap-y-2 text-sm">
        <span className="mr-2 font-mono text-2xs tracking-label text-text-subtle uppercase">
          Try
        </span>
        {examples.map((example) => (
          <button
            key={example.value}
            type="button"
            onClick={() => {
              setValue(example.value);
              inputRef.current?.focus();
            }}
            className="inline-flex min-h-7 items-center rounded-md px-2 py-1 text-left font-mono text-xs text-text-muted transition-colors hover:bg-surface-2 hover:text-text"
          >
            {example.label}
          </button>
        ))}
      </div>
    </div>
  );
}
