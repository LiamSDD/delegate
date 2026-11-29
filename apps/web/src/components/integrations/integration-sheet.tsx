"use client";

import type { ExportContext } from "@delegate/interop/export";
import { Check, Copy } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import {
  type EnabledFeatures,
  type ExportDownload,
  exportDownloads,
  type Integration,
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
  const files = missing.length === 0 ? exportDownloads(integration, ctx) : [];
  return (
    <article
      aria-label={`Set up ${integration.name}`}
      className="card flex min-w-0 flex-col gap-4 p-4 sm:p-6"
    >
      <header className="flex flex-col gap-1">
        <p className="eyebrow">{METHOD_LABELS[integration.method]}</p>
        <h3 className="font-serif text-xl tracking-heading break-words text-text">
          {integration.name}
        </h3>
      </header>
      {note === null ? null : (
        <p className="rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-sm text-warning">
          {note}
        </p>
      )}
      {missing.length === 0 ? null : (
        <p className="rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm text-text-muted">
          {missing.map((feature) => FEATURE_NAMES[feature] ?? feature).join(" and ")}{" "}
          {missing.length === 1 ? "is" : "are"} not switched on on this deployment yet, so this
          setup will not work here until then.
        </p>
      )}
      <ol className="flex list-decimal flex-col gap-2 pl-4 text-sm text-text-muted marker:text-text-subtle">
        {integration.steps.map((step) => (
          <li key={step} className="text-pretty">
            {step}
          </li>
        ))}
      </ol>
      {values.length === 0 ? null : (
        <dl className="flex flex-col gap-3">
          {values.map((entry) => (
            <div key={entry.label} className="flex min-w-0 flex-col gap-1.5">
              <dt className="text-xs font-medium text-text-muted">{entry.label}</dt>
              <dd className="flex min-w-0 items-center gap-2 rounded-md border border-border bg-surface-2 py-1 pr-1 pl-3">
                <code className="min-w-0 flex-1 truncate py-0.5 font-mono text-xs text-text">
                  {entry.value}
                </code>
                <CopyButton text={entry.value} label={entry.label} />
              </dd>
            </div>
          ))}
        </dl>
      )}
      {files.length === 0 ? null : (
        <div className="flex flex-wrap gap-2">
          {files.map((file, index) => (
            <button
              key={file.filename}
              type="button"
              className={cn("btn btn-sm", index === 0 ? "btn-primary" : "btn-secondary")}
              onClick={() => {
                save(file);
              }}
            >
              Download {file.filename}
            </button>
          ))}
        </div>
      )}
      <p className="field-hint border-t border-border pt-4 text-pretty">
        Files show <code className="font-mono">{ctx.tokenPlaceholder}</code> where your token goes;
        they never contain a real one.{" "}
        <Link href="/settings/connections" className="link">
          Create an API token
        </Link>{" "}
        ·{" "}
        <a href={integration.docUrl} target="_blank" rel="noreferrer" className="link">
          {integration.name} docs
        </a>
      </p>
    </article>
  );
}
