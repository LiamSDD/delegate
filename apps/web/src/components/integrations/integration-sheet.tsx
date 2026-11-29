"use client";

import type { ExportContext } from "@delegate/interop/export";
import { Check, Copy, Download } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import {
  type EnabledFeatures,
  type ExportDownload,
  exportDownloads,
  type Integration,
  integrationSteps,
  integrationValues,
  METHOD_LABELS,
  missingFeatures,
  unconfirmedNote,
} from "@/lib/integrations/catalogue";
import { cn } from "@/lib/utils";

const FEATURE_NAMES: Record<string, string> = {
  a2a: "A2A",
  exports: "file exports",
  openapiLegacy: "the OpenAPI 3.0 and Swagger 2.0 documents",
  standardWebhooks: "REST Hooks",
  gohighlevel: "the GoHighLevel action",
};

function save(file: ExportDownload): void {
  const url = URL.createObjectURL(new Blob([file.content], { type: file.mime }));
  const link = document.createElement("a");
  link.href = url;
  link.download = file.filename;
  link.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1_000);
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-ghost btn-xs"
      aria-label={`Copy ${label}`}
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => {
            setCopied(false);
          }, 1_500);
        });
      }}
    >
      {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

export function IntegrationSheet({
  integration,
  ctx,
  enabled,
}: {
  integration: Integration;
  ctx: ExportContext;
  enabled: EnabledFeatures;
}) {
  const note = unconfirmedNote(integration);
  const missing = missingFeatures(integration, enabled);
  const values = integrationValues(integration, ctx);
  const steps = integrationSteps(integration, enabled);
  const files = missing.length === 0 ? exportDownloads(integration, ctx) : [];
  return (
    <article
      aria-label={`Set up ${integration.name}`}
      className="@container card flex min-w-0 flex-col overflow-hidden"
    >
      <header className="flex min-w-0 flex-col gap-1 border-b border-border px-4 py-4 @sm:px-5">
        <p className="eyebrow">{METHOD_LABELS[integration.method]}</p>
        <h3 className="title-section break-words">{integration.name}</h3>
      </header>
      <div className="flex min-w-0 flex-col gap-5 p-4 @sm:p-5">
        {note === null ? null : (
          <p className="rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-sm break-words text-warning">
            {note}
          </p>
        )}
        {missing.length === 0 ? null : (
          <p className="card-muted px-3 py-2 text-sm break-words text-text-muted">
            {missing.map((feature) => FEATURE_NAMES[feature] ?? feature).join(" and ")}{" "}
            {missing.length === 1 ? "is" : "are"} not switched on on this deployment yet, so this
            setup will not work here until then.
          </p>
        )}
        <ol className="flex min-w-0 flex-col gap-3">
          {steps.map((step, index) => (
            <li key={step} className="flex min-w-0 gap-3 text-sm text-text-muted">
              <span
                aria-hidden="true"
                className="flex size-5 shrink-0 items-center justify-center rounded-sm bg-surface-2 text-2xs font-medium text-text tabular shadow-[inset_0_0_0_1px_var(--border)]"
              >
                {index + 1}
              </span>
              <span className="min-w-0 break-words text-pretty">{step}</span>
            </li>
          ))}
        </ol>
        {values.length === 0 ? null : (
          <dl className="flex min-w-0 flex-col gap-3">
            {values.map((entry) => (
              <div key={entry.label} className="flex min-w-0 flex-col gap-1.5">
                <dt className="text-xs font-medium text-text-muted">{entry.label}</dt>
                <dd className="flex h-9 min-w-0 items-center gap-2 rounded-md border border-border bg-surface-2 pr-1 pl-3">
                  <code className="min-w-0 flex-1 truncate font-mono text-xs text-text">
                    {entry.value}
                  </code>
                  <CopyButton text={entry.value} label={entry.label} />
                </dd>
              </div>
            ))}
          </dl>
        )}
        {files.length === 0 ? null : (
          <div className="flex min-w-0 flex-wrap gap-2">
            {files.map((file, index) => (
              <button
                key={file.filename}
                type="button"
                className={cn(
                  "btn btn-sm max-w-full",
                  index === 0 ? "btn-primary" : "btn-secondary",
                )}
                onClick={() => {
                  save(file);
                }}
              >
                <Download aria-hidden="true" />
                <span className="truncate">Download {file.filename}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      <footer className="border-t border-border bg-surface-2/50 px-4 py-3 @sm:px-5">
        <p className="field-hint text-pretty">
          Files show <code className="font-mono">{ctx.tokenPlaceholder}</code> where your token
          goes; they never contain a real one.{" "}
          <Link href="/settings/connections" className="link">
            Create an API token
          </Link>{" "}
          ·{" "}
          {integration.guide === undefined ? null : (
            <>
              <Link href={integration.guide.href} className="link">
                {integration.guide.label}
              </Link>{" "}
              ·{" "}
            </>
          )}
          <a href={integration.docUrl} target="_blank" rel="noreferrer" className="link">
            {integration.name} docs
          </a>
        </p>
      </footer>
    </article>
  );
}
