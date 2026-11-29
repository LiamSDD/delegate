"use client";

import {
  CircleCheck,
  CircleSlash,
  FileWarning,
  Gauge,
  Globe,
  RefreshCw,
  RotateCcw,
  ShieldX,
  Unplug,
  Wallet,
  XCircle,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { type ReactNode, useState } from "react";

import type { RunEvent } from "@delegate/runtime";

import { type Brief, briefStats } from "@/lib/runs/brief";
import { resumeNotices } from "@/lib/runs/resume";
import { formatDuration, type Outcome } from "@/lib/runs/run-view";
import type { RunnableMissionId } from "@/lib/m2-contract";
import { startRun, type StartRunRequest } from "@/lib/runs/start-run";
import type { StreamState } from "@/lib/runs/stream-state";
import { MAX_AUTO_RETRIES } from "@/lib/runs/stream-state";
import { cn } from "@/lib/utils";

import { actionButton, LiveDot, primaryButton } from "./primitives";

export function Banner({
  tone,
  icon,
  title,
  children,
  action,
}: {
  tone: "neutral" | "accent" | "success" | "warning" | "danger";
  icon: ReactNode;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "@container animate-fade-in rounded-lg border",
        tone === "neutral" && "border-border bg-surface shadow-xs",
        tone === "accent" && "border-accent/30 bg-accent-soft",
        tone === "success" && "border-success/30 bg-success-soft",
        tone === "warning" && "border-warning/30 bg-warning-soft",
        tone === "danger" && "border-danger/30 bg-danger-soft",
      )}
    >
      <div className="flex flex-col gap-3 px-4 py-3 @xl:flex-row @xl:items-center @xl:gap-4">
        <div className="flex min-w-0 flex-1 gap-3">
          <span
            aria-hidden="true"
            className={cn(
              "flex h-5 shrink-0 items-center",
              tone === "neutral" && "text-text-muted",
              tone === "accent" && "text-accent",
              tone === "success" && "text-success",
              tone === "warning" && "text-warning",
              tone === "danger" && "text-danger",
            )}
          >
            {icon}
          </span>
          <div className="flex min-w-0 flex-col gap-0.5">
            <p className="title-card break-words">{title}</p>
            {children === undefined ? null : (
              <div className="text-sm break-words text-text-muted">{children}</div>
            )}
          </div>
        </div>
        {action === undefined ? null : (
          <div className="flex shrink-0 flex-wrap items-center gap-2 pl-7 @xl:pl-0">{action}</div>
        )}
      </div>
    </div>
  );
}

export function ResumedBanner({ events }: { events: readonly RunEvent[] }) {
  const notices = resumeNotices(events);
  const last = notices.at(-1);
  if (last === undefined) return null;
  return (
    <Banner
      tone="accent"
      icon={<RotateCcw className="size-4" />}
      title={
        notices.length === 1
          ? "Resumed after restart"
          : `Resumed ${String(notices.length)}× after restarts`
      }
    >
      {last.reason}{" "}
      <span className="text-xs text-text-subtle tabular">
        {new Date(last.at).toLocaleTimeString()}
      </span>
    </Banner>
  );
}

export type RunAgainInput = {
  missionId: RunnableMissionId;
  input: StartRunRequest["input"];
  parentRunId?: string;
} | null;

export function RunAgainButton({
  input,
  label = "Run again",
  secondary = false,
}: {
  input: RunAgainInput;
  label?: string;
  secondary?: boolean;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (input === null) return null;
  return (
    <span className="flex flex-col items-start gap-1 @xl:items-end">
      <button
        type="button"
        disabled={pending}
        className={secondary ? actionButton : primaryButton}
        onClick={() => {
          setPending(true);
          setError(null);
          void startRun(input).then((result) => {
            if (result.ok) {
              router.push(`/runs/${result.runId}`);
              return;
            }
            setPending(false);
            setError(result.message);
          });
        }}
      >
        {pending ? (
          <RefreshCw className="size-3.5 motion-safe:animate-spin" aria-hidden="true" />
        ) : null}
        {pending ? "Starting…" : label}
      </button>
      {error === null ? null : (
        <span role="alert" className="max-w-64 text-xs text-danger @xl:text-right">
          {error}
        </span>
      )}
    </span>
  );
}

export function StreamBanner({
  stream,
  onReconnect,
}: {
  stream: StreamState;
  onReconnect: () => void;
}) {
  const reconnect = (
    <button type="button" className={actionButton} onClick={onReconnect}>
      Reconnect
    </button>
  );
  switch (stream.phase) {
    case "connecting":
      return (
        <Banner
          tone="neutral"
          icon={<LiveDot className="size-2" />}
          title="Connecting to the run…"
        />
      );
    case "replaying":
      return (
        <Banner
          tone="accent"
          icon={<LiveDot className="size-2" />}
          title={`Replaying ${String(stream.replayCount ?? 0)} event${stream.replayCount === 1 ? "" : "s"}…`}
        >
          Rebuilding the view from the run’s event log.
        </Banner>
      );
    case "reconnecting":
      return (
        <Banner
          tone="warning"
          icon={<Unplug className="size-4" />}
          title="Connection lost. Reconnecting…"
          action={reconnect}
        >
          Attempt {stream.attempt} of {MAX_AUTO_RETRIES}. The run keeps going on the server; the
          view resumes from the last event it received.
        </Banner>
      );
    case "disconnected":
      return (
        <Banner
          tone="danger"
          icon={<Unplug className="size-4" />}
          title="Stream disconnected"
          action={reconnect}
        >
          Automatic retries gave up. The run may still be in progress on the server.
        </Banner>
      );
    case "live":
    case "ended":
    case "not_found":
      return null;
  }
}

const OUTCOME_COPY: Record<
  Exclude<Outcome["kind"], "completed">,
  { title: string; tone: "neutral" | "warning" | "danger"; icon: ReactNode }
> = {
  failed: { title: "Run failed", tone: "danger", icon: <XCircle className="size-4" /> },
  cancelled: { title: "Stopped by you", tone: "neutral", icon: <CircleSlash className="size-4" /> },
  budget: { title: "Budget reached", tone: "warning", icon: <Wallet className="size-4" /> },
  policy: { title: "Stopped by policy", tone: "danger", icon: <ShieldX className="size-4" /> },
  capacity: {
    title: "Free model capacity used up",
    tone: "warning",
    icon: <Gauge className="size-4" />,
  },
  site_unreachable: {
    title: "Could not read the company site",
    tone: "warning",
    icon: <Globe className="size-4" />,
  },
  invalid_input: {
    title: "Input rejected",
    tone: "neutral",
    icon: <CircleSlash className="size-4" />,
  },
  unsupported: {
    title: "Nothing survived verification",
    tone: "warning",
    icon: <FileWarning className="size-4" />,
  },
  plan_rejected: {
    title: "Plan rejected",
    tone: "neutral",
    icon: <CircleSlash className="size-4" />,
  },
  synthesis_invalid: {
    title: "The deliverable did not pass validation",
    tone: "danger",
    icon: <FileWarning className="size-4" />,
  },
  worker_lost: {
    title: "The worker stopped responding",
    tone: "danger",
    icon: <Unplug className="size-4" />,
  },
  runtime_unavailable: {
    title: "Runtime not available",
    tone: "neutral",
    icon: <CircleSlash className="size-4" />,
  },
};

export function OutcomeBanner({
  outcome,
  durationMs,
  brief,
  input,
}: {
  outcome: Outcome;
  durationMs: number;
  brief: Brief | null;
  input: RunAgainInput;
}) {
  if (outcome.kind === "completed") {
    const stats = brief === null ? null : briefStats(brief);
    return (
      <Banner
        tone="success"
        icon={<CircleCheck className="size-4" />}
        title="Run completed"
        action={<RunAgainButton input={input} />}
      >
        <dl className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-muted tabular">
          <div className="flex gap-1.5">
            <dt>duration</dt>
            <dd className="text-text">{formatDuration(durationMs)}</dd>
          </div>
          {stats === null ? null : (
            <>
              <div className="flex gap-1.5">
                <dt>sources</dt>
                <dd className="text-text">{stats.sources}</dd>
              </div>
              <div className="flex gap-1.5">
                <dt>claims</dt>
                <dd className="text-text">{stats.claims}</dd>
              </div>
              <div className="flex gap-1.5">
                <dt>citations resolved</dt>
                <dd className="text-text">
                  {stats.verifiedCitations}/{stats.citations}
                </dd>
              </div>
              {stats.insufficient === 0 ? null : (
                <div className="flex gap-1.5">
                  <dt>gaps</dt>
                  <dd className="text-text">{stats.insufficient}</dd>
                </div>
              )}
            </>
          )}
        </dl>
        <p className="mt-1">{outcome.message}</p>
      </Banner>
    );
  }
  const copy = OUTCOME_COPY[outcome.kind];
  return (
    <Banner
      tone={copy.tone}
      icon={copy.icon}
      title={copy.title}
      action={<RunAgainButton input={input} />}
    >
      <p>
        {outcome.message}
        {outcome.code === null ? null : (
          <span className="ml-1.5 font-mono text-xs text-text-subtle">{outcome.code}</span>
        )}
      </p>
      <p className="text-xs text-text-subtle tabular">after {formatDuration(durationMs)}</p>
    </Banner>
  );
}
