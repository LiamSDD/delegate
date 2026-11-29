"use client";

import { policyLabel } from "@delegate/policy/display";
import type { RunEvent } from "@delegate/runtime";
import { Hand } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { z } from "zod";

import { pendingToolCalls, type PendingToolCall } from "@/lib/runs/tool-approvals";

import { actionButton, alertBox, Chip, Eyebrow, primaryButton } from "./primitives";

const errorSchema = z.object({ error: z.object({ message: z.string() }) });

const pendingSchema = z.object({
  approvals: z.array(
    z.object({
      approvalId: z.string(),
      tool: z.string(),
      argsJson: z.string(),
      argsSha256: z.string().regex(/^[0-9a-f]{64}$/),
    }),
  ),
});

interface FullArguments {
  text: string;
  sha256: string;
}

const ARGUMENT_POLL_MS = 1_000;
const ARGUMENT_POLL_ATTEMPTS = 30;

function pretty(json: string): string {
  try {
    return JSON.stringify(JSON.parse(json) as unknown, null, 2);
  } catch {
    return json;
  }
}

function useFullArguments(runId: string, approvalId: string) {
  const [args, setArgs] = useState<FullArguments | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async (attempt: number) => {
      try {
        const response = await fetch(`/api/runs/${runId}/tool-approval`, { cache: "no-store" });
        const parsed = pendingSchema.safeParse(await response.json().catch(() => null));
        const match = parsed.success
          ? parsed.data.approvals.find((entry) => entry.approvalId === approvalId)
          : undefined;
        if (cancelled) return;
        if (match !== undefined) {
          setArgs({ text: pretty(match.argsJson), sha256: match.argsSha256 });
          return;
        }
      } catch {
        if (cancelled) return;
      }
      if (attempt + 1 >= ARGUMENT_POLL_ATTEMPTS) {
        setFailed(true);
        return;
      }
      timer = setTimeout(() => void load(attempt + 1), ARGUMENT_POLL_MS);
    };
    void load(0);
    return () => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [runId, approvalId]);
  return { args, failed };
}

function Card({ runId, call }: { runId: string; call: PendingToolCall }) {
  const headingId = useId();
  const [state, setState] = useState<"idle" | "approving" | "rejecting" | "sent">("idle");
  const [error, setError] = useState<string | null>(null);
  const { args, failed } = useFullArguments(runId, call.approvalId);
  const busy = state !== "idle";

  const send = async (decision: "approved" | "rejected") => {
    setState(decision === "approved" ? "approving" : "rejecting");
    setError(null);
    try {
      const response = await fetch(`/api/runs/${runId}/tool-approval`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          decision === "approved"
            ? { approvalId: call.approvalId, decision, argsSha256: args?.sha256 }
            : { approvalId: call.approvalId, decision },
        ),
      });
      if (response.ok) {
        setState("sent");
        return;
      }
      const parsed = errorSchema.safeParse(await response.json().catch(() => null));
      setError(
        parsed.success ? parsed.data.error.message : `The server answered HTTP ${response.status}.`,
      );
    } catch {
      setError("Could not reach the server. Try again.");
    }
    setState("idle");
  };

  return (
    <section
      aria-labelledby={headingId}
      className="@container panel overflow-hidden border-warning/40 motion-safe:animate-card-in"
    >
      <div className="flex min-w-0 flex-col gap-1.5 border-b border-warning/20 bg-warning-soft/60 px-4 py-4 @xl:px-6">
        <span className="flex flex-wrap items-center gap-2">
          <Chip tone="warning">
            <Hand className="size-3" aria-hidden="true" />
            Approval needed
          </Chip>
          <Eyebrow>connector tool</Eyebrow>
        </span>
        <h2 id={headingId} className="title-section break-words">
          Run <code className="font-mono text-base font-medium">{call.action}</code>
          {call.server === null ? null : (
            <>
              {" "}
              on <code className="font-mono text-base font-medium">{call.server}</code>?
            </>
          )}
        </h2>
        <p className="text-sm text-text-muted">{policyLabel(call.reason)}</p>
      </div>
      <div className="flex flex-col gap-3 px-4 py-4 @xl:px-6">
        <div className="flex flex-wrap items-center gap-2">
          <Chip tone="warning">side effects</Chip>
          <Chip>full arguments, exactly as they will be sent</Chip>
        </div>
        <pre
          tabIndex={0}
          aria-label="Full tool arguments"
          className="code-block max-h-80 overflow-auto break-all whitespace-pre-wrap"
        >
          {args !== null ? (
            args.text
          ) : failed ? (
            "The full arguments could not be loaded, so this call cannot be approved here."
          ) : (
            <>
              <span className="sr-only">Loading the full arguments…</span>
              <span aria-hidden="true" className="flex flex-col gap-2">
                <span className="skeleton block h-3 w-2/3" />
                <span className="skeleton block h-3 w-1/2" />
                <span className="skeleton block h-3 w-3/5" />
              </span>
            </>
          )}
        </pre>
        {args === null ? null : (
          <p className="font-mono text-2xs break-all text-text-subtle">sha256 {args.sha256}</p>
        )}
        <p className="text-xs text-text-subtle">
          The run is paused. Unanswered requests are rejected after 10 minutes. The decision is
          recorded in the run log and the audit view.
        </p>
        {error === null ? null : (
          <p role="alert" className={alertBox}>
            {error}
          </p>
        )}
      </div>
      <div className="flex flex-wrap gap-2 border-t border-border bg-surface-2/60 px-4 py-3 @xl:px-6">
        <button
          type="button"
          className={primaryButton}
          disabled={busy || args === null}
          onClick={() => {
            void send("approved");
          }}
        >
          {state === "approving" ? "Approving…" : state === "sent" ? "Sent" : "Approve this call"}
        </button>
        <button
          type="button"
          className={actionButton}
          disabled={busy}
          onClick={() => {
            void send("rejected");
          }}
        >
          {state === "rejecting" ? "Rejecting…" : "Reject"}
        </button>
      </div>
    </section>
  );
}

export function ToolApprovalCards({
  runId,
  events,
  running,
}: {
  runId: string;
  events: readonly RunEvent[];
  running: boolean;
}) {
  const pending = useMemo(() => pendingToolCalls(events), [events]);
  if (!running || pending.length === 0) return null;
  return (
    <div className="flex flex-col gap-4">
      {pending.map((call) => (
        <Card key={call.approvalId} runId={runId} call={call} />
      ))}
    </div>
  );
}
