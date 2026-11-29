"use client";

import { STUDIO_COPY, STUDIO_LIMITS, type Dataset, type VersionView } from "@delegate/studio";
import { RefreshCw } from "lucide-react";
import { useState } from "react";

import { EmptyState } from "@/components/ui/page";
import type { StudioClient } from "@/lib/studio/api-client";
import { formatBytes } from "@/lib/studio/labels";
import { errorNotice, type Notice } from "@/lib/studio/notices";
import type { ChangeGate } from "@/lib/studio/workbench-model";

import { CsvButton, CsvPreviewCard, useCsvPick } from "./csv-preview";
import { DatabasePanel, PanelHeading, panelEmpty } from "./database-panel";
import { StudioNotice } from "./notice";

export function DataTab({
  client,
  projectId,
  version,
  gate,
  pending,
  onBind,
  database = false,
}: {
  client: StudioClient;
  projectId: string;
  version: VersionView | null;
  gate: ChangeGate;
  pending: readonly Dataset[];
  onBind: (dataset: Dataset) => void;
  database?: boolean;
}) {
  const csv = useCsvPick();
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const datasets = version?.spec.datasets ?? [];
  const full = datasets.length + pending.length >= STUDIO_LIMITS.datasets;
  const disabled = !gate.allowed || full || uploading;

  const upload = () => {
    if (csv.state.kind !== "ready") return;
    setUploading(true);
    setNotice(null);
    void client.uploadDataset(projectId, csv.state.preview.upload).then((result) => {
      setUploading(false);
      if (!result.ok) {
        setNotice(errorNotice(result.error, "dataset"));
        return;
      }
      csv.clear();
      onBind(result.data.dataset);
    });
  };

  return (
    <div className="@container flex min-w-0 flex-col gap-6">
      <section aria-labelledby="data-bound" className="flex min-w-0 flex-col gap-3">
        <PanelHeading
          id="data-bound"
          title="Datasets in this version"
          count={`${String(datasets.length)} of ${String(STUDIO_LIMITS.datasets)}`}
        />
        {datasets.length === 0 && pending.length === 0 ? (
          <EmptyState
            className={panelEmpty}
            title="No dataset in this version yet."
            description="Upload a CSV below; charts and tables in the project read their rows from it."
          />
        ) : (
          <ul className="stagger grid min-w-0 gap-2 @2xl:grid-cols-2">
            {[
              ...datasets.map((d) => ({ dataset: d, unsaved: false })),
              ...pending.map((d) => ({ dataset: d, unsaved: true })),
            ].map(({ dataset, unsaved }) => (
              <li
                key={`${dataset.id}-${String(unsaved)}`}
                className="card flex min-w-0 flex-col gap-2.5 p-3"
              >
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="flex min-w-0 flex-wrap items-center gap-2 text-sm font-medium text-text">
                    <span className="min-w-0 break-words">{dataset.name}</span>
                    {unsaved ? <span className="badge badge-warning">unsaved</span> : null}
                  </span>
                  <span className="text-xs text-text-subtle tabular">
                    {dataset.rows.toLocaleString("en-GB")} rows · {dataset.columns.length} columns ·{" "}
                    {formatBytes(dataset.bytes)}
                  </span>
                </span>
                <span className="flex min-w-0 flex-wrap gap-1">
                  {dataset.columns.map((column) => (
                    <span key={column.id} className="badge max-w-full">
                      <span className="truncate">
                        {column.label} · {column.type}
                      </span>
                    </span>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section
        aria-labelledby="data-upload"
        className="card flex min-w-0 flex-col gap-3 p-3 @sm:p-4"
      >
        <PanelHeading
          id="data-upload"
          title="Upload a CSV"
          description={STUDIO_COPY.datasetRules}
        />
        {gate.reason === null ? null : (
          <p className="rounded-md bg-surface-2 px-3 py-2 text-xs text-text-muted text-pretty">
            {gate.reason}
          </p>
        )}
        {full ? (
          <p className="rounded-md bg-surface-2 px-3 py-2 text-xs text-text-muted text-pretty">
            This version already holds {STUDIO_LIMITS.datasets} datasets, the most a project can
            bind.
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          <CsvButton
            label="Choose a CSV"
            disabled={disabled}
            onPick={(file) => {
              setNotice(null);
              void csv.pick(file);
            }}
          />
          {csv.state.kind === "ready" ? (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={upload}
              disabled={disabled}
            >
              {uploading ? (
                <RefreshCw className="motion-safe:animate-spin" aria-hidden="true" />
              ) : null}
              {uploading ? "Uploading…" : "Upload and bind"}
            </button>
          ) : null}
        </div>
        <CsvPreviewCard state={csv.state} onClear={csv.clear} />
        {notice === null ? null : (
          <StudioNotice role="alert" tone={notice.tone} title={notice.title}>
            {notice.body}
          </StudioNotice>
        )}
        <p className="field-hint border-t border-border pt-3 text-pretty">
          Binding adds the dataset to your unsaved changes; Save makes it a version.
        </p>
      </section>
      {database ? (
        <section
          aria-labelledby="data-project-database"
          className="flex min-w-0 flex-col gap-4 border-t border-border pt-6"
        >
          <div className="flex min-w-0 flex-col gap-1">
            <h3 id="data-project-database" className="title-section">
              Project database
            </h3>
            <p className="text-xs text-text-muted text-pretty">
              Tables hosted by Delegate for this project, reached through the Data API below.
              Datasets above are fixed files inside a version; these rows change without one.
            </p>
          </div>
          <DatabasePanel projectId={projectId} />
        </section>
      ) : null}
    </div>
  );
}
