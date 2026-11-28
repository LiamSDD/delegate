"use client";

import type { ExportContext } from "@delegate/interop/export";
import Link from "next/link";
import { useState } from "react";

import { primaryButton, quietButton } from "@/components/settings/models/shared";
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
      className={quietButton}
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
      className="flex min-w-0 flex-col gap-5 rounded-lg border border-border bg-surface p-5"
    >
      <header className="flex flex-col gap-1">
        <p className="font-mono text-2xs tracking-label text-text-subtle uppercase">
          {METHOD_LABELS[integration.method]}
        </p>
        <h3 className="text-lg font-medium text-text">{integration.name}</h3>
      </header>
      {note === null ? null : (
        <p className="rounded-md border border-warning/40 bg-warning-soft px-3 py-2 text-sm text-warning">
          {note}
        </p>
      )}
      {missing.length === 0 ? null : (
        <p className="rounded-md border border-border bg-surface-2 px-3 py-2 text-sm text-text-muted">
          {missing.map((feature) => FEATURE_NAMES[feature] ?? feature).join(" and ")}{" "}
          {missing.length === 1 ? "is" : "are"} not switched on on this deployment yet, so this
          setup will not work here until then.
        </p>
      )}
      <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm text-text-muted">
        {integration.steps.map((step) => (
          <li key={step} className="text-pretty">
            {step}
          </li>
        ))}
      </ol>
      {values.length === 0 ? null : (
        <dl className="flex flex-col gap-3">
          {values.map((entry) => (
            <div key={entry.label} className="flex min-w-0 flex-col gap-1">
              <dt className="text-xs text-text-subtle">{entry.label}</dt>
              <dd className="flex min-w-0 items-center gap-2">
                <code className="min-w-0 flex-1 truncate rounded-md border border-border bg-surface-2 px-2 py-1 font-mono text-xs text-text">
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
          {files.map((file) => (
            <button
              key={file.filename}
              type="button"
              className={primaryButton}
              onClick={() => {
                save(file);
              }}
            >
              Download {file.filename}
            </button>
          ))}
        </div>
      )}
      <p className="text-xs text-text-subtle text-pretty">
        Files show <code className="font-mono">{ctx.tokenPlaceholder}</code> where your token goes;
        they never contain a real one.{" "}
        <Link
          href="/settings/connections"
          className="text-text underline underline-offset-4 hover:text-accent"
        >
          Create an API token
        </Link>{" "}
        ·{" "}
        <a
          href={integration.docUrl}
          target="_blank"
          rel="noreferrer"
          className="text-text underline underline-offset-4 hover:text-accent"
        >
          {integration.name} docs
        </a>
      </p>
    </article>
  );
}
