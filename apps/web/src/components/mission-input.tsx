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
import { saveAutoApprovePlans } from "@/lib/runs/automation-client";
import { startRun } from "@/lib/runs/start-run";
import { cn } from "@/lib/utils";

const SEGMENT_CLASS =
  "inline-flex h-6.5 items-center rounded-md px-2.5 text-xs font-medium whitespace-nowrap transition-colors";
const SEGMENT_ON_CLASS = "bg-surface text-text shadow-xs ring-1 ring-border";
const SEGMENT_OFF_CLASS = "text-text-muted hover:text-text";
const SWITCH_CLASS =
  "relative h-4 w-7 shrink-0 rounded-full bg-border-strong transition-colors peer-checked:bg-accent peer-focus-visible:ring-2 peer-focus-visible:ring-focus after:absolute after:top-0.5 after:left-0.5 after:size-3 after:rounded-full after:bg-surface after:shadow-xs after:transition-transform peer-checked:after:translate-x-3";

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
  const [savingAuto, setSavingAuto] = useState(false);
  const autoHintId = useId();
  const [autopilot, setAutopilot] = useState(false);
  const [panelHost, setPanelHost] = useState<HTMLDivElement | null>(null);
  const departmentId = useId();
  const autoId = useId();
  const autopilotId = useId();
  const autopilotHintId = useId();
  const goal = detected?.kind === "goal";
  const awaitingRepo = detected === null && awaitsRepo(value);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("focus") !== "mission") return;
    inputRef.current?.focus();
    window.history.replaceState(window.history.state, "", window.location.pathname);
  }, []);

  return (
    <div className="flex min-w-0 flex-col gap-4 @container">
      <div
        ref={setPanelHost}
        className="panel relative min-w-0 shadow-md transition-colors focus-within:border-accent"
      >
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
          className="flex min-w-0 flex-col"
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
            className="h-14 w-full min-w-0 rounded-t-xl bg-transparent px-4 text-base text-text outline-none placeholder:text-text-subtle focus-visible:outline-none @lg:h-16 @lg:px-5 @lg:text-md"
          />
          <div
            className={cn(
              "flex min-h-11 min-w-0 items-center gap-3 pr-2.5 pb-2.5 pl-4 @lg:pl-5",
              models ? "flex-wrap gap-y-1.5 @lg:flex-nowrap" : null,
            )}
          >
            <div
              id={statusId}
              aria-live="polite"
              className={cn("min-w-0 flex-1 text-sm", models ? "basis-full @lg:basis-auto" : null)}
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
                    className="block truncate text-sm text-danger"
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
                    className="flex min-w-0 items-center gap-2 text-xs text-text-subtle"
                  >
                    <span className="badge shrink-0">
                      <KindGlyph kind="repo" className="size-3" />
                      Repo X-ray
                    </span>
                    <span className="truncate">
                      <span className="sr-only @md:not-sr-only">keep typing </span>owner/repo
                    </span>
                  </motion.span>
                ) : detected === null ? (
                  <motion.span
                    key="idle"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.14 }}
                    className="flex min-w-0 items-center gap-1.5 truncate text-xs text-text-subtle"
                  >
                    <span className="hidden @md:inline">Detects</span>
                    <span>company URL</span>
                    <span aria-hidden="true">·</span>
                    <span>github.com/owner/repo</span>
                    <span aria-hidden="true">·</span>
                    <span>a goal</span>
                    {studio ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>a site to build</span>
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
                    <span className="badge shrink-0 text-text">
                      {detected.kind === "build" ? (
                        <LayoutTemplate className="size-3" strokeWidth={1.75} aria-hidden="true" />
                      ) : (
                        <KindGlyph kind={detected.kind} className="size-3" />
                      )}
                      {detected.label}
                    </span>
                    {detected.kind === "goal" || detected.kind === "build" ? null : (
                      <span className="truncate font-mono text-2xs text-text-muted">
                        {detected.target}
                      </span>
                    )}
                  </motion.span>
                )}
              </AnimatePresence>
            </div>
            {models ? (
              <div className="-ml-2 min-w-0 flex-1 @lg:ml-0 @lg:max-w-64 @lg:flex-none">
                <ModelPicker
                  onError={setStartError}
                  {...(panelHost === null ? {} : { panelHost })}
                />
              </div>
            ) : null}
            <button
              type="submit"
              aria-disabled={detected === null || starting}
              className="btn btn-primary btn-sm aria-disabled:pointer-events-auto aria-disabled:cursor-not-allowed"
            >
              {starting
                ? "Starting…"
                : awaitingRepo
                  ? "Run Repo X-ray"
                  : runLabelFor(detected, {
                      companyMission: mission,
                      autopilot: goal && autopilot,
                    })}
              <CornerDownLeft strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        </Form>
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-b-xl border-t border-border bg-surface-2/50 px-2.5 py-2.5 @lg:px-3">
          {offered?.kind === "build" ? (
            <div
              role="radiogroup"
              aria-label="Build in Studio or run as a goal"
              className="segmented"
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
                    SEGMENT_CLASS,
                    asGoal === choice ? SEGMENT_ON_CLASS : SEGMENT_OFF_CLASS,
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
            hidden={detected?.kind !== "company"}
            className="segmented"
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
                className={cn(SEGMENT_CLASS, mission === id ? SEGMENT_ON_CLASS : SEGMENT_OFF_CLASS)}
              >
                {label}
              </button>
            ))}
          </div>
          {mission === "automation-audit" && detected?.kind === "company" ? (
            <div className="flex min-w-0 items-center gap-2">
              <label htmlFor={departmentId} className="shrink-0 text-xs text-text-muted">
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
                className="field h-8 w-36 min-w-0 text-xs"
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
              <span aria-hidden="true" className={SWITCH_CLASS} />
              Autopilot
              <span id={autopilotHintId} className="hidden text-text-subtle @2xl:inline">
                brief, then up to 3 follow-up missions; each keeps its approvals
              </span>
            </label>
          ) : null}
          <label
            htmlFor={autoId}
            title="Applies to every run in this workspace. Also under Settings, Automation."
            className={cn(
              "ml-auto flex cursor-pointer items-center gap-2 pr-1 text-xs text-text-muted",
              savingAuto ? "cursor-progress opacity-70" : null,
            )}
          >
            <input
              id={autoId}
              type="checkbox"
              checked={autoApprove}
              disabled={savingAuto}
              aria-describedby={autoHintId}
              onChange={(event) => {
                const next = event.target.checked;
                setAutoApprove(next);
                setSavingAuto(true);
                void saveAutoApprovePlans(next).then((result) => {
                  setSavingAuto(false);
                  if (result.ok) {
                    setAutoApprove(result.data);
                    return;
                  }
                  setAutoApprove(!next);
                  setStartError(`Auto-approve was not changed. ${result.message}`);
                });
              }}
              className="peer sr-only"
            />
            <span aria-hidden="true" className={SWITCH_CLASS} />
            Auto-approve plans
            <span id={autoHintId} className="sr-only">
              Applies to every run in this workspace.
            </span>
          </label>
        </div>
      </div>
      {examples.length === 0 ? null : (
        <div className="flex max-w-full flex-wrap items-center justify-center gap-x-1 gap-y-1 text-xs text-text-subtle">
          <span className="mr-1">Try</span>
          {examples.map((example, index) => (
            <span key={example.value} className="flex min-w-0 items-center gap-1">
              {index === 0 ? null : <span aria-hidden="true">·</span>}
              <button
                type="button"
                onClick={() => {
                  setValue(example.value);
                  inputRef.current?.focus();
                }}
                className="min-w-0 truncate rounded-sm px-1 py-0.5 text-text-muted underline-offset-4 transition-colors hover:text-text hover:underline"
              >
                {example.label}
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
