"use client";

import {
  ASSISTANT_FEATURE_ID,
  STUDIO_COPY,
  STUDIO_LIMITS,
  type AiFeature,
  type ProjectView,
  type SpecOp,
  type VersionView,
} from "@delegate/studio";
import { Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import type { AiKeysView } from "@/server/studio/ai/views";

import { type BlockRef } from "./ai-result";
import { loadKeys, requestChange } from "./client";
import { describeFeature, KIND_COPY } from "./feature-draft";
import { FeatureForm } from "./feature-form";
import { KeysSection } from "./keys-section";
import { TryBox } from "./try-box";
import { buttonClass, labelClass, Meter, Notice, quietClass, Section } from "./ui";

export interface AiPanelProps {
  project: ProjectView;
  version: VersionView | null;
  enabled: boolean;
  onHighlight?: (ref: BlockRef) => void;
  onChangeStarted?: (runId: string) => void;
}

export const AI_PANEL_COPY = {
  off: {
    title: "AI is switched off on this deployment",
    body: "The assistant and AI features you declare are kept with the project. They answer once an operator switches the AI gateway on; until then no call is made.",
  },
  noVersion: "Build a first version, then add an assistant and AI features to it.",
  running: "A build or change is running. AI settings can change when it finishes.",
  saving: "Saving as a new version. The preview updates when the change finishes.",
  intro:
    "Each call is one visitor input to a feature you declared here, answered by a free model through Delegate's gateway and checked before it is shown. There is no free-form chat and no conversation history.",
} as const;

export function AiPanelOff() {
  return (
    <Notice tone="neutral" title={AI_PANEL_COPY.off.title}>
      {AI_PANEL_COPY.off.body}
    </Notice>
  );
}

export function UsageSummary({ usage }: { usage: AiKeysView["usage"] }) {
  const full = usage.today.used >= usage.today.limit;
  const busy = usage.shared.usedThisMinute >= usage.shared.minute;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <span className={labelClass}>Today</span>
        <span className="font-mono text-xs text-text tabular">
          {usage.today.used.toLocaleString("en")} / {usage.today.limit.toLocaleString("en")} calls
        </span>
      </div>
      <Meter
        used={usage.today.used}
        limit={usage.today.limit}
        label="AI calls this project made today"
      />
      <p className="text-2xs text-text-subtle text-pretty">
        Counted across the preview, share links and exported copies
        {usage.guest ? "; guest projects get half" : ""}. Each visitor address may make{" "}
        {usage.perAddress.minute} calls a minute and {usage.perAddress.hour} an hour. Every Studio
        site shares {usage.shared.minute} calls a minute and {usage.shared.day.toLocaleString("en")}{" "}
        a day, a quarter of the free model budget, so embedded sites cannot starve builds.
      </p>
      {full ? (
        <Notice tone="warning" title="Allowance used">
          {STUDIO_COPY.aiQuota}
        </Notice>
      ) : null}
      {!full && busy ? (
        <Notice tone="warning" title="AI is at capacity">
          {STUDIO_COPY.aiAtCapacity}
        </Notice>
      ) : null}
    </div>
  );
}

function FeatureRow({
  feature,
  token,
  locked,
  onRemove,
}: {
  feature: AiFeature;
  token: string;
  locked: boolean;
  onRemove: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <li className="flex flex-col gap-2 rounded-md border border-border bg-surface px-3 py-2.5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="flex items-center gap-2">
            <span className="text-sm font-medium text-text">{feature.label}</span>
            <span className="rounded-full border border-border px-1.5 py-px font-mono text-2xs text-text-subtle">
              {KIND_COPY[feature.kind].title}
            </span>
          </span>
          <span className="text-2xs text-text-muted">{describeFeature(feature)}</span>
        </div>
        <div className="flex shrink-0 gap-1">
          <button
            type="button"
            className={quietClass}
            aria-expanded={open}
            onClick={() => {
              setOpen(!open);
            }}
          >
            {open ? "Close" : "Try"}
          </button>
          <button
            type="button"
            className={quietClass}
            disabled={locked}
            aria-label={`Remove ${feature.label}`}
            onClick={onRemove}
          >
            <Trash2 className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>
      {open ? (
        <TryBox
          token={token}
          featureId={feature.id}
          label={KIND_COPY[feature.kind].inputLabel}
          placeholder="Paste or type a visitor's text"
          maxChars={feature.inputMaxChars}
          action="Run"
          multiline
        />
      ) : null}
    </li>
  );
}

export function AiPanel({ project, version, enabled, onHighlight, onChangeStarted }: AiPanelProps) {
  const projectId = project.project.id;
  const [keys, setKeys] = useState<AiKeysView | null>(null);
  const [keysError, setKeysError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState<"idle" | "pending" | "sent">("idle");
  const [changeError, setChangeError] = useState<string | null>(null);

  const [generation, setGeneration] = useState(0);
  const refresh = useCallback(() => {
    setGeneration((value) => value + 1);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let current = true;
    void loadKeys(projectId).then((loaded) => {
      if (!current) return;
      if (loaded.ok) {
        setKeys(loaded.value);
        setKeysError(null);
      } else setKeysError(loaded.message);
    });
    return () => {
      current = false;
    };
  }, [enabled, projectId, generation]);

  if (!enabled) return <AiPanelOff />;
  if (version === null)
    return (
      <Notice tone="neutral" title="No version yet">
        {AI_PANEL_COPY.noVersion}
      </Notice>
    );

  const spec = version.spec;
  const token = version.preview.token;
  const locked = project.activeRun !== null || saving === "pending";

  const change = async (ops: SpecOp[]) => {
    setSaving("pending");
    setChangeError(null);
    const result = await requestChange(projectId, version.version.id, ops);
    if (!result.ok) {
      setSaving("idle");
      setChangeError(result.message);
      return false;
    }
    setSaving("sent");
    onChangeStarted?.(result.value.runId);
    return true;
  };

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <p className="text-xs text-text-muted text-pretty">{AI_PANEL_COPY.intro}</p>
      {project.activeRun === null ? null : (
        <Notice tone="neutral" title="Busy">
          {AI_PANEL_COPY.running}
        </Notice>
      )}
      {saving === "sent" ? (
        <Notice tone="success" title="Change requested">
          {AI_PANEL_COPY.saving}
        </Notice>
      ) : null}
      {changeError === null ? null : (
        <Notice tone="danger" title="The change was not saved">
          {changeError}
        </Notice>
      )}

      <Section id="ai-usage" title="Allowance">
        {keys === null ? (
          <p className="text-xs text-text-subtle">{keysError ?? "Reading today's usage…"}</p>
        ) : (
          <UsageSummary usage={keys.usage} />
        )}
      </Section>

      <Section
        id="ai-assistant"
        title="Site assistant"
        aside={
          <button
            type="button"
            role="switch"
            aria-checked={spec.assistant.enabled}
            aria-label="Site assistant"
            disabled={locked}
            onClick={() => {
              void change([
                {
                  op: "set_assistant",
                  assistant: { ...spec.assistant, enabled: !spec.assistant.enabled },
                },
              ]);
            }}
            className="group relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border border-border bg-surface-2 transition-colors aria-checked:border-accent aria-checked:bg-accent disabled:opacity-60"
          >
            <span className="ml-0.5 size-3.5 rounded-full bg-surface shadow-sm transition-transform group-aria-checked:translate-x-4" />
          </button>
        }
      >
        <p className="text-xs text-text-muted text-pretty">
          Answers visitors&apos; questions from this site&apos;s own pages and cites the block it
          used. When the pages do not say, it says so instead of guessing.
        </p>
        {spec.assistant.enabled ? (
          <TryBox
            token={token}
            featureId={ASSISTANT_FEATURE_ID}
            label="Ask it what a visitor would ask"
            placeholder="When are you open?"
            maxChars={keys?.usage.assistantInputMax ?? 1_000}
            action="Ask"
            multiline={false}
            {...(onHighlight === undefined ? {} : { onHighlight })}
          />
        ) : null}
      </Section>

      <Section
        id="ai-features"
        title="AI features"
        aside={
          <span className="font-mono text-2xs text-text-subtle tabular">
            {spec.aiFeatures.length} / {STUDIO_LIMITS.aiFeatures}
          </span>
        }
      >
        {spec.aiFeatures.length === 0 && !adding ? (
          <p className="text-xs text-text-muted text-pretty">
            No features yet. A feature is one fixed job, such as sorting enquiries or summarising
            reviews, with settings you choose; visitors can only send it text.
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {spec.aiFeatures.map((feature) => (
              <FeatureRow
                key={feature.id}
                feature={feature}
                token={token}
                locked={locked}
                onRemove={() => {
                  void change([{ op: "remove_ai_feature", featureId: feature.id }]);
                }}
              />
            ))}
          </ul>
        )}
        {adding ? (
          <FeatureForm
            existing={spec.aiFeatures}
            pending={saving === "pending"}
            onCancel={() => {
              setAdding(false);
            }}
            onSubmit={(feature) => {
              void change([{ op: "set_ai_feature", feature }]).then((ok) => {
                if (ok) setAdding(false);
              });
            }}
          />
        ) : (
          <button
            type="button"
            className={`${buttonClass} self-start`}
            disabled={locked || spec.aiFeatures.length >= STUDIO_LIMITS.aiFeatures}
            onClick={() => {
              setAdding(true);
            }}
          >
            <Plus className="size-3.5" aria-hidden="true" />
            Add a feature
          </button>
        )}
      </Section>

      <Section id="ai-keys" title="Exported copies">
        {keys === null ? (
          <p className="text-xs text-text-subtle">{keysError ?? "Reading keys…"}</p>
        ) : (
          <KeysSection
            projectId={projectId}
            keys={keys.keys}
            keyLimit={keys.keyLimit}
            now={Date.parse(keys.checkedAt)}
            onChanged={refresh}
          />
        )}
      </Section>
    </div>
  );
}
