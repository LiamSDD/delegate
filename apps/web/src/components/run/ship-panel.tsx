"use client";

import { policyLabel } from "@delegate/policy/display";
import type { RunEvent, TestRunSummary } from "@delegate/runtime";
import { ArrowRight, Download, GitPullRequest, Hand } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { z } from "zod";

import {
  buildShipView,
  COMMAND_PURPOSE_LABELS,
  parsePatch,
  type PatchFile,
  type ShipCommandView,
  shipStatusLabel,
  type ShipView,
} from "@/lib/runs/ship";
import { formatDuration } from "@/lib/runs/run-view";
import { cn } from "@/lib/utils";

import {
  actionButton,
  alertBox,
  cardTitle,
  Chip,
  Eyebrow,
  LiveDot,
  PanelPlaceholder,
  primaryButton,
  type Tone,
} from "./primitives";

const errorSchema = z.object({ error: z.object({ message: z.string() }) });

function testTone(summary: TestRunSummary | null | undefined): Tone {
  if (summary === null || summary === undefined) return "neutral";
  if (summary.command === null) return "neutral";
  if (summary.timedOut === true) return "warning";
  return summary.passed === true ? "success" : "danger";
}

function testLabel(summary: TestRunSummary | null | undefined): string {
  if (summary === null || summary === undefined) return "pending";
  if (summary.command === null) return "none detected";
  if (summary.timedOut === true) return "timed out";
  return `${summary.passed === true ? "passed" : "failed"} · exit ${summary.exitCode ?? "?"} · ${formatDuration(summary.durationMs)}`;
}

function download(fileName: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1_000);
}

function TestComparison({ view }: { view: ShipView }) {
  const rows: { label: string; before: TestRunSummary | null; after: TestRunSummary | null }[] = [
    { label: "Tests", before: view.baseline?.test ?? null, after: view.after?.test ?? null },
    { label: "Lint", before: view.baseline?.lint ?? null, after: view.after?.lint ?? null },
    {
      label: "Typecheck",
      before: view.baseline?.typecheck ?? null,
      after: view.after?.typecheck ?? null,
    },
  ].filter((row) => row.label === "Tests" || row.before !== null || row.after !== null);
  return (
    <section aria-label="Tests before and after" className="flex flex-col gap-3">
      <p className={cardTitle}>Repository checks · before → after</p>
      <div className="@container card flex flex-col divide-y divide-border overflow-hidden">
        {rows.map((row) => (
          <div
            key={row.label}
            className="flex flex-col gap-1.5 px-4 py-3 @xl:flex-row @xl:items-center @xl:gap-3"
          >
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="title-card">{row.label}</span>
              <span className="truncate font-mono text-2xs text-text-subtle">
                {row.after?.command ??
                  row.before?.command ??
                  view.workspace?.profile.commands.test?.argv.join(" ") ??
                  "—"}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Chip tone={testTone(row.before)}>{testLabel(row.before)}</Chip>
              <ArrowRight className="size-3 shrink-0 text-text-subtle" aria-hidden="true" />
              <Chip tone={testTone(row.after)}>{testLabel(row.after)}</Chip>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function DiffFileView({ file }: { file: PatchFile }) {
  const [open, setOpen] = useState(true);
  return (
    <div className="card overflow-hidden">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen((value) => !value);
        }}
        className={cn(
          "flex w-full items-center gap-2 bg-surface-2 px-3 py-2 text-left",
          open && "border-b border-border",
        )}
      >
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-text">{file.path}</span>
        <Chip
          tone={
            file.status === "added" ? "success" : file.status === "deleted" ? "danger" : "neutral"
          }
        >
          {file.status}
        </Chip>
        <span className="text-xs text-success tabular">+{file.additions}</span>
        <span className="text-xs text-danger tabular">−{file.deletions}</span>
      </button>
      {open ? (
        file.binary ? (
          <p className="animate-fade-in px-3 py-2 text-xs text-text-muted">
            Binary file; download the patch to inspect it.
          </p>
        ) : (
          <div className="animate-fade-in overflow-x-auto">
            <table className="w-full border-collapse font-mono text-2xs leading-5">
              <tbody>
                {file.hunks.flatMap((hunk, hunkIndex) => [
                  <tr key={`h${hunkIndex}`} className="bg-surface-2 text-text-subtle">
                    <td colSpan={3} className="px-3 py-0.5 whitespace-pre">
                      {hunk.header}
                    </td>
                  </tr>,
                  ...hunk.lines.map((line, lineIndex) => (
                    <tr
                      key={`l${hunkIndex}-${lineIndex}`}
                      className={cn(
                        line.kind === "add" && "bg-success-soft",
                        line.kind === "del" && "bg-danger-soft",
                      )}
                    >
                      <td className="w-10 px-2 text-right text-text-subtle tabular select-none">
                        {line.oldNo ?? ""}
                      </td>
                      <td className="w-10 px-2 text-right text-text-subtle tabular select-none">
                        {line.newNo ?? ""}
                      </td>
                      <td className="px-2 whitespace-pre text-text">
                        <span aria-hidden="true" className="mr-1 text-text-subtle select-none">
                          {line.kind === "add" ? "+" : line.kind === "del" ? "−" : " "}
                        </span>
                        <span className="sr-only">
                          {line.kind === "add" ? "added: " : line.kind === "del" ? "removed: " : ""}
                        </span>
                        {line.text}
                      </td>
                    </tr>
                  )),
                ])}
              </tbody>
            </table>
          </div>
        )
      ) : null}
    </div>
  );
}

function DiffViewer({ view }: { view: ShipView }) {
  const files = useMemo(() => (view.diff === null ? [] : parsePatch(view.diff.patch)), [view.diff]);
  if (view.diff === null) return null;
  return (
    <section aria-label="Diff" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline gap-2">
        <p className={cardTitle}>
          Diff · {view.diff.stat.files} file{view.diff.stat.files === 1 ? "" : "s"}
        </p>
        <span className="text-xs text-success tabular">+{view.diff.stat.additions}</span>
        <span className="text-xs text-danger tabular">−{view.diff.stat.deletions}</span>
        <span className="text-xs text-text-subtle tabular">
          base <span className="font-mono">{view.diff.baseSha.slice(0, 7)}</span> ·{" "}
          {view.diff.rounds} round
          {view.diff.rounds === 1 ? "" : "s"}
        </span>
      </div>
      {view.diff.summary === "" ? null : (
        <p className="card-muted px-3 py-2 text-xs text-text-muted">
          <span className="font-medium text-text">
            Engineer’s note (model output, unverified):{" "}
          </span>
          {view.diff.summary}
        </p>
      )}
      <div className="stagger flex flex-col gap-2">
        {files.map((file) => (
          <DiffFileView key={file.path} file={file} />
        ))}
      </div>
    </section>
  );
}

function CommandRow({ command }: { command: ShipCommandView }) {
  const [open, setOpen] = useState(command.exitCode !== 0);
  const failed = command.exitCode !== 0;
  return (
    <li className="border-b border-border last:border-b-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen((value) => !value);
        }}
        className="flex w-full items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-surface-2/60"
      >
        <span className="w-16 shrink-0 text-xs text-text-subtle">
          {COMMAND_PURPOSE_LABELS[command.purpose]}
        </span>
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-text">
          $ {command.command}
        </span>
        <Chip tone={command.timedOut ? "warning" : failed ? "danger" : "success"}>
          {command.timedOut ? "timeout" : `exit ${command.exitCode ?? "?"}`}
        </Chip>
        <span className="hidden w-14 text-right text-xs text-text-subtle tabular @md:inline">
          {formatDuration(command.durationMs)}
        </span>
      </button>
      {open && command.output !== "" ? (
        <pre className="max-h-64 animate-fade-in overflow-auto border-t border-border bg-surface-2 px-3 py-2 font-mono text-2xs leading-5 whitespace-pre-wrap text-text-muted">
          {command.truncated ? "… (earlier output truncated)\n" : ""}
          {command.output}
        </pre>
      ) : null}
    </li>
  );
}

function CommandLog({
  commands,
  running,
}: {
  commands: readonly ShipCommandView[];
  running: boolean;
}) {
  return (
    <section aria-label="Sandbox command log" className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <p className={cardTitle}>Sandbox commands · {commands.length}</p>
        {running ? <LiveDot className="text-accent" /> : null}
      </div>
      {commands.length === 0 ? (
        <PanelPlaceholder
          waiting={running}
          waitingText="Waiting for the sandbox to start…"
          emptyText="No command ran."
        >
          <span className="skeleton h-4 w-3/4" />
          <span className="skeleton h-4 w-1/2" />
        </PanelPlaceholder>
      ) : (
        <ol aria-live="polite" className="@container card overflow-hidden">
          {commands.map((command) => (
            <CommandRow key={command.key} command={command} />
          ))}
        </ol>
      )}
    </section>
  );
}

type Submission = "idle" | "approving" | "rejecting" | "sent";

function ShipApprovalCard({ runId, view }: { runId: string; view: ShipView }) {
  const approval = view.approval;
  const [submission, setSubmission] = useState<Submission>("idle");
  const [error, setError] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const headingId = useId();
  if (approval?.status !== "pending") return null;
  const busy = submission !== "idle";
  const pr = approval.mode === "pull_request";

  const send = async (body: unknown, mode: "approving" | "rejecting") => {
    setSubmission(mode);
    setError(null);
    try {
      const response = await fetch(`/api/runs/${runId}/ship`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (response.ok) {
        setSubmission("sent");
        return;
      }
      const parsed = errorSchema.safeParse(await response.json().catch(() => null));
      setError(
        parsed.success ? parsed.data.error.message : `The server answered HTTP ${response.status}.`,
      );
    } catch {
      setError("Could not reach the server. Try again.");
    }
    setSubmission("idle");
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
          <Eyebrow>{pr ? "pull request" : "patch"}</Eyebrow>
        </span>
        <h2 id={headingId} className="title-section break-words">
          {pr ? `Open a pull request on ${approval.repo}?` : "Hand over this change as a patch?"}
        </h2>
        <p className="text-sm text-text-muted">{policyLabel(approval.reason)}</p>
        <p className="font-mono text-2xs break-all text-text-subtle">
          {pr ? `${approval.branch} → ${approval.base}` : approval.branch} ·{" "}
          {approval.diffStat.files} file
          {approval.diffStat.files === 1 ? "" : "s"} · +{approval.diffStat.additions} −
          {approval.diffStat.deletions}
        </p>
      </div>
      <div className="flex flex-col gap-3 px-4 py-4 @xl:px-6">
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-text-muted">
          <span>Tests</span>
          <Chip tone={testTone(approval.baseline)}>{testLabel(approval.baseline)}</Chip>
          <ArrowRight className="size-3 shrink-0 text-text-subtle" aria-hidden="true" />
          <Chip tone={testTone(approval.after)}>{testLabel(approval.after)}</Chip>
        </div>
        {rejecting && submission !== "sent" ? (
          <label className="field-label flex max-w-xl flex-col gap-1.5">
            Reason (optional, kept in the audit log)
            <input
              value={reason}
              maxLength={500}
              disabled={busy}
              onChange={(event) => {
                setReason(event.target.value);
              }}
              className="field font-normal"
            />
          </label>
        ) : null}
        {error === null ? null : (
          <p role="alert" className={alertBox}>
            {error}
          </p>
        )}
        <p className="text-xs text-text-subtle">
          Review the diff below first. Nothing leaves the sandbox until you decide; without a
          decision the request times out as rejected.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-border bg-surface-2/60 px-4 py-3 @xl:px-6">
        {submission === "sent" ? (
          <p role="status" className="flex items-center gap-2 text-sm text-text-muted">
            <LiveDot className="text-accent" />
            Decision recorded; the run continues.
          </p>
        ) : rejecting ? (
          <>
            <button
              type="button"
              disabled={busy}
              className="btn btn-danger btn-sm"
              onClick={() => {
                void send(
                  reason.trim() === ""
                    ? { decision: "rejected" }
                    : { decision: "rejected", reason: reason.trim() },
                  "rejecting",
                );
              }}
            >
              {submission === "rejecting" ? "Rejecting…" : "Reject"}
            </button>
            <button
              type="button"
              disabled={busy}
              className={actionButton}
              onClick={() => {
                setRejecting(false);
              }}
            >
              Back
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              disabled={busy}
              className={primaryButton}
              onClick={() => {
                void send({ decision: "approved" }, "approving");
              }}
            >
              {submission === "approving"
                ? "Approving…"
                : pr
                  ? "Approve and open PR"
                  : "Approve patch"}
            </button>
            <button
              type="button"
              disabled={busy}
              className={actionButton}
              onClick={() => {
                setRejecting(true);
              }}
            >
              Reject
            </button>
          </>
        )}
      </div>
    </section>
  );
}

function ShipResultCard({ view }: { view: ShipView }) {
  const result = view.result;
  if (result === null) return null;
  if (result.status === "opened" && view.pullRequest !== null)
    return (
      <section className="card flex animate-fade-in flex-col gap-2 border-success/30 p-4">
        <Chip tone="success" className="w-fit">
          Shipped
        </Chip>
        <a
          href={view.pullRequest.url}
          target="_blank"
          rel="noreferrer noopener"
          className="link inline-flex w-fit items-center gap-2 text-base font-medium"
        >
          <GitPullRequest className="size-4 text-success" aria-hidden="true" />
          {view.pullRequest.repo}#{view.pullRequest.number}
        </a>
        <p className="font-mono text-2xs text-text-subtle">
          {view.pullRequest.branch} → {view.pullRequest.base} · commit{" "}
          {view.pullRequest.commitSha.slice(0, 7)}
        </p>
      </section>
    );
  if (result.status === "patch_ready" && result.patch !== undefined) {
    const patch = result.patch;
    return (
      <section className="card flex animate-fade-in flex-col gap-3 p-4">
        <Chip tone="success" className="w-fit">
          Patch ready
        </Chip>
        <p className="text-sm text-text-muted">{policyLabel(result.reason)}</p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={primaryButton}
            onClick={() => {
              download(patch.fileName, patch.content, "text/x-diff");
            }}
          >
            <Download className="size-3.5" aria-hidden="true" />
            Download {patch.fileName}
          </button>
          {result.testReport === undefined ? null : (
            <button
              type="button"
              className={actionButton}
              onClick={() => {
                download(
                  patch.fileName.replace(/\.patch$/, "-tests.md"),
                  result.testReport ?? "",
                  "text/markdown",
                );
              }}
            >
              Test report
            </button>
          )}
        </div>
        <p className="text-xs text-text-subtle">
          Apply with:{" "}
          <code className="rounded-xs bg-surface-2 px-1 py-0.5 text-xs text-text">
            git apply {patch.fileName}
          </code>
        </p>
      </section>
    );
  }
  return (
    <section className="card flex animate-fade-in flex-col gap-2 p-4">
      <Chip className="w-fit">Not shipped</Chip>
      <p className="text-sm text-text-muted">{policyLabel(result.reason)}</p>
    </section>
  );
}

export function ShipPanel({
  runId,
  events,
  running,
}: {
  runId: string;
  events: readonly RunEvent[];
  running: boolean;
}) {
  const view = useMemo(() => buildShipView(events), [events]);
  const status = shipStatusLabel(view, running);
  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <Eyebrow>Ship-a-PR{view.repo === null ? "" : ` · ${view.repo}`}</Eyebrow>
        <h2 className="title-section">{view.title ?? "Improvement"}</h2>
        <div className="flex flex-wrap items-center gap-2">
          <Chip
            tone={
              view.result?.status === "opened"
                ? "success"
                : view.approval?.status === "pending"
                  ? "accent"
                  : "neutral"
            }
          >
            {status}
          </Chip>
          {view.workspace === null ? null : (
            <span className="text-xs text-text-subtle">
              {view.workspace.sandboxKind} sandbox · {view.workspace.profile.ecosystem}
              {view.workspace.profile.packageManager === null
                ? ""
                : ` · ${view.workspace.profile.packageManager}`}{" "}
              · base {view.workspace.baseSha.slice(0, 7)}
            </span>
          )}
        </div>
      </header>
      <ShipApprovalCard runId={runId} view={view} />
      <ShipResultCard view={view} />
      {view.acceptance.length === 0 ? null : (
        <section aria-label="Acceptance criteria" className="card-muted flex flex-col gap-2 p-4">
          <p className={cardTitle}>Acceptance criteria · for your review</p>
          <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-text-muted marker:text-text-subtle">
            {view.acceptance.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>
      )}
      <TestComparison view={view} />
      <DiffViewer view={view} />
      <CommandLog commands={view.commands} running={running} />
    </div>
  );
}
