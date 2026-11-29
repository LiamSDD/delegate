"use client";

import { CODE_LIMITS, STUDIO_CODE_COPY, type SandboxUsage } from "@delegate/studio";
import { useEffect, useMemo, useState, type SyntheticEvent } from "react";
import { z } from "zod";

import { ModelPicker } from "@/components/model-picker/model-picker";
import { Chip, Eyebrow } from "@/components/run/primitives";
import { useRunStream } from "@/components/run/use-run-stream";
import { isByokEnabled } from "@/flags";

import { CodeRunPanel, CpuMeter } from "./code-run-view";
import { foldCodeRun } from "./code-state";

const StartedSchema = z.object({ projectId: z.uuid(), runId: z.uuid() });
const RefusedSchema = z.object({
  error: z.object({ code: z.string(), message: z.string() }),
  fallback: z.object({ tier: z.literal("kit"), message: z.string() }).optional(),
});
const UsageSchema = z.object({
  usage: z.object({
    tier: z.enum(["owner", "connected", "guest"]),
    usedMs: z.number(),
    limitMs: z.number(),
    studioUsedMs: z.number(),
    studioLimitMs: z.number(),
    resetsAt: z.string(),
  }),
  message: z.string().nullable(),
});

const TEMPLATES = [
  { id: "vite-react", label: "Vite and React", note: "A static app that previews here" },
  {
    id: "next-app",
    label: "Next.js",
    note: "A server app, built and tested in the sandbox; download it to run it",
  },
] as const;

function LiveRun({
  runId,
  usage,
  onUseKit,
}: {
  runId: string;
  usage: SandboxUsage | null;
  onUseKit?: () => void;
}) {
  const { events } = useRunStream(runId);
  const view = useMemo(() => foldCodeRun(events), [events]);
  return (
    <CodeRunPanel view={view} usage={usage} {...(onUseKit === undefined ? {} : { onUseKit })} />
  );
}

export function CodeTierEntry({
  initialBrief = "",
  onUseKit,
  models = isByokEnabled({}),
}: {
  initialBrief?: string;
  onUseKit?: (brief: string) => void;
  models?: boolean;
}) {
  const [brief, setBrief] = useState(initialBrief);
  const [template, setTemplate] = useState<(typeof TEMPLATES)[number]["id"]>("vite-react");
  const [pending, setPending] = useState(false);
  const [refusal, setRefusal] = useState<{ message: string; kit: boolean } | null>(null);
  const [runId, setRunId] = useState<string | null>(null);
  const [usage, setUsage] = useState<SandboxUsage | null>(null);
  const [quotaNote, setQuotaNote] = useState<string | null>(null);
  const [modelError, setModelError] = useState<string | null>(null);
  const [panelHost, setPanelHost] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/studio/code/usage", { credentials: "same-origin" })
      .then(async (response) => (response.ok ? UsageSchema.safeParse(await response.json()) : null))
      .then((parsed) => {
        if (cancelled || parsed?.success !== true) return;
        setUsage(parsed.data.usage);
        setQuotaNote(parsed.data.message);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [runId]);

  const pickKit =
    onUseKit === undefined
      ? undefined
      : () => {
          onUseKit(brief);
        };

  async function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setRefusal(null);
    try {
      const response = await fetch("/api/studio/code/projects", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ brief, templateId: template }),
      });
      const body: unknown = await response.json().catch(() => null);
      const started = StartedSchema.safeParse(body);
      if (response.ok && started.success) {
        setRunId(started.data.runId);
        return;
      }
      const refused = RefusedSchema.safeParse(body);
      setRefusal({
        message: refused.success ? refused.data.error.message : "The code build could not start.",
        kit: refused.success && refused.data.fallback !== undefined,
      });
    } catch {
      setRefusal({ message: STUDIO_CODE_COPY.sandboxUnavailable, kit: true });
    } finally {
      setPending(false);
    }
  }

  if (runId !== null)
    return (
      <LiveRun
        runId={runId}
        usage={usage}
        {...(pickKit === undefined ? {} : { onUseKit: pickKit })}
      />
    );

  return (
    <section aria-labelledby="code-entry-heading" className="flex flex-col gap-5">
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="code-entry-heading">
            <Eyebrow>Build as code</Eyebrow>
          </h2>
          <Chip tone="warning">Experimental</Chip>
        </div>
        <p className="max-w-prose text-sm text-text-muted">{STUDIO_CODE_COPY.tierNote}</p>
      </header>
      <div ref={setPanelHost} className="relative">
        <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-4">
          <label className="flex flex-col gap-1.5 text-sm">
            <span className="text-text">Describe the app</span>
            <textarea
              value={brief}
              onChange={(event) => {
                setBrief(event.target.value);
              }}
              required
              minLength={3}
              maxLength={CODE_LIMITS.briefChars}
              rows={4}
              className="rounded-md border border-border bg-surface px-3 py-2 text-text focus-visible:outline-2 focus-visible:outline-accent"
            />
          </label>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm text-text">Template</legend>
            {TEMPLATES.map((option) => (
              <label key={option.id} className="flex items-start gap-2 text-sm">
                <input
                  type="radio"
                  name="template"
                  value={option.id}
                  checked={template === option.id}
                  onChange={() => {
                    setTemplate(option.id);
                  }}
                  className="mt-1"
                />
                <span>
                  <span className="text-text">{option.label}</span>{" "}
                  <span className="text-text-muted">{option.note}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {quotaNote === null ? null : <p className="text-sm text-warning">{quotaNote}</p>}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={pending || brief.trim().length < 3}
              className="rounded-md bg-accent px-3 py-1.5 text-sm text-accent-fg disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {pending ? "Starting the sandbox build…" : "Write it as code"}
            </button>
            {models ? (
              <div className="min-w-0 max-w-full sm:max-w-64">
                <ModelPicker
                  onError={setModelError}
                  {...(panelHost === null ? {} : { panelHost })}
                />
              </div>
            ) : null}
          </div>
          {modelError === null ? null : (
            <p role="alert" className="text-sm text-danger">
              {modelError}
            </p>
          )}
        </form>
      </div>
      {refusal === null ? null : (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-md border border-border-strong bg-surface-2 p-4"
        >
          <p className="text-sm text-text">{refusal.message}</p>
          {refusal.kit && pickKit !== undefined ? (
            <button
              type="button"
              onClick={pickKit}
              className="self-start rounded-md border border-border px-3 py-1.5 text-sm text-text hover:bg-surface"
            >
              Build it with the kit
            </button>
          ) : null}
        </div>
      )}
      {usage === null ? null : <CpuMeter usage={usage} />}
    </section>
  );
}
