"use client";

import { Download, RefreshCw, Upload } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";

import {
  BUCKET_NAME_PATTERN,
  createDataClient,
  fileDownloadPath,
  publicFileUrl,
  type BucketView,
  type DataClient,
  type DataClientError,
  type StorageOverview,
  type StorageUsage,
  type StoredFileView,
} from "@/lib/studio/data-client";
import { formatBytes, relativeTime } from "@/lib/studio/labels";
import { cn } from "@/lib/utils";

import { actionButton, Chip, Eyebrow, primaryButton, useNow } from "../run/primitives";
import { fieldClass, labelClass } from "../studio-ai/ui";
import { ConfirmAction, CopyButton, localError, RequestError } from "./database-panel";
import { StudioNotice } from "./notice";

export const STORAGE_COPY = {
  loading: "Loading storage…",
  unavailable: "File storage is not available on this deployment.",
  intro: "Buckets hold the files this project's app uploads and serves through the Data API.",
  noBuckets: "No buckets yet. Create one, then upload files to it.",
  bucketName: "Lowercase letters, digits, _ and -, starting with a letter (48 at most).",
  publicRead: "Anyone with a file's public link can download it without a key.",
  ownedFilesLabel: "Files belong to the signed-in app user",
  ownedFiles:
    "With it on, app users reach only their own files through the Data API; the project key still sees every file.",
  noFiles: "No files in this bucket yet.",
} as const;

type PanelState =
  | { kind: "loading" }
  | { kind: "error"; error: DataClientError }
  | { kind: "ready"; overview: StorageOverview; refreshError: DataClientError | null };

function fullDate(iso: string): string {
  const at = new Date(iso);
  return Number.isNaN(at.getTime())
    ? iso
    : at.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
}

function fileCount(count: number): string {
  return `${count.toLocaleString("en-GB")} ${count === 1 ? "file" : "files"}`;
}

export function StoragePanel({ projectId }: { projectId: string }) {
  const client = useMemo(() => createDataClient(), []);
  const [state, setState] = useState<PanelState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void client.storage(projectId).then((result) => {
      if (!active) return;
      setState(
        result.ok
          ? { kind: "ready", overview: result.data, refreshError: null }
          : { kind: "error", error: result.error },
      );
    });
    return () => {
      active = false;
    };
  }, [attempt, client, projectId]);

  const reload = useCallback(() => {
    void client.storage(projectId).then((result) => {
      setState((current) =>
        result.ok
          ? { kind: "ready", overview: result.data, refreshError: null }
          : current.kind === "ready"
            ? { ...current, refreshError: result.error }
            : { kind: "error", error: result.error },
      );
    });
  }, [client, projectId]);

  if (state.kind === "loading")
    return (
      <p role="status" className="text-sm text-text-muted">
        {STORAGE_COPY.loading}
      </p>
    );

  if (state.kind === "error") {
    if (state.error.code === "not_available")
      return (
        <StudioNotice role="status" title="Not available here">
          {STORAGE_COPY.unavailable}
        </StudioNotice>
      );
    return (
      <div className="flex flex-col gap-2">
        <RequestError error={state.error} title="Storage could not be loaded" />
        <button
          type="button"
          className={cn(actionButton, "self-start")}
          onClick={() => {
            setState({ kind: "loading" });
            setAttempt((count) => count + 1);
          }}
        >
          <RefreshCw className="size-3.5" aria-hidden="true" />
          Try again
        </button>
      </div>
    );
  }

  const { overview } = state;
  const current =
    overview.buckets.find((bucket) => bucket.name === selected) ?? overview.buckets[0] ?? null;

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <UsageSummary usage={overview.usage} />
      {state.refreshError === null ? null : (
        <RequestError error={state.refreshError} title="The latest figures could not be loaded" />
      )}
      <section aria-labelledby="storage-buckets" className="flex min-w-0 flex-col gap-3">
        <h3 id="storage-buckets">
          <Eyebrow>Buckets · {overview.buckets.length}</Eyebrow>
        </h3>
        <p className="text-xs text-text-muted text-pretty">{STORAGE_COPY.intro}</p>
        {overview.buckets.length === 0 ? (
          <p className="text-sm text-text-muted">{STORAGE_COPY.noBuckets}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
            {overview.buckets.map((bucket) => {
              const active = bucket.id === current?.id;
              return (
                <li key={bucket.id}>
                  <button
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setSelected(bucket.name);
                    }}
                    className={cn(
                      "flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus",
                      active ? "bg-surface-2" : "hover:bg-surface-2/60",
                    )}
                  >
                    <span className="font-mono text-sm break-all text-text">{bucket.name}</span>
                    {bucket.publicRead ? <Chip tone="accent">public read</Chip> : null}
                    {bucket.ownedFiles ? <Chip>owned files</Chip> : null}
                    <span className="ml-auto font-mono text-2xs text-text-subtle tabular">
                      {fileCount(bucket.files)} · {formatBytes(bucket.bytes)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <CreateBucketForm
          client={client}
          projectId={projectId}
          onCreated={(name) => {
            setSelected(name);
            reload();
          }}
        />
      </section>
      {current === null ? null : (
        <BucketDetail
          key={current.id}
          client={client}
          projectId={projectId}
          bucket={current}
          usage={overview.usage}
          publicBase={overview.publicBase}
          onChanged={reload}
          onDeleted={() => {
            setSelected(null);
            reload();
          }}
        />
      )}
    </div>
  );
}

function UsageSummary({ usage }: { usage: StorageUsage }) {
  const share = usage.limit <= 0 ? 0 : Math.min(100, (usage.bytes / usage.limit) * 100);
  return (
    <section aria-labelledby="storage-usage" className="flex flex-col gap-2">
      <h3 id="storage-usage">
        <Eyebrow>Usage</Eyebrow>
      </h3>
      <dl className="flex flex-col gap-2">
        <div className="flex flex-col gap-1">
          <div className="flex items-baseline justify-between gap-3 text-xs">
            <dt className="text-text-muted">Storage</dt>
            <dd className="font-mono text-text tabular">
              {formatBytes(usage.bytes)} of {formatBytes(usage.limit)}
            </dd>
          </div>
          <div aria-hidden="true" className="h-1 overflow-hidden rounded-full bg-surface-2">
            <div
              className={cn("h-full rounded-full", share >= 90 ? "bg-warning" : "bg-accent")}
              style={{ width: `${String(share)}%` }}
            />
          </div>
        </div>
        <div className="flex items-baseline justify-between gap-3 text-xs">
          <dt className="text-text-muted">Files</dt>
          <dd className="font-mono text-text tabular">
            {fileCount(usage.files)} · at most {formatBytes(usage.fileLimit)} each
          </dd>
        </div>
      </dl>
    </section>
  );
}

function SettingToggle({
  label,
  help,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  help: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <label className="flex items-start gap-2 text-sm text-text">
      <input
        type="checkbox"
        className="mt-0.5"
        checked={checked}
        disabled={disabled}
        aria-describedby={id}
        onChange={(event) => {
          onChange(event.target.checked);
        }}
      />
      <span className="flex flex-col gap-0.5">
        {label}
        <span id={id} className="text-xs text-text-muted text-pretty">
          {help}
        </span>
      </span>
    </label>
  );
}

function CreateBucketForm({
  client,
  projectId,
  onCreated,
}: {
  client: DataClient;
  projectId: string;
  onCreated: (name: string) => void;
}) {
  const id = useId();
  const [name, setName] = useState("");
  const [publicRead, setPublicRead] = useState(false);
  const [ownedFiles, setOwnedFiles] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<DataClientError | null>(null);
  const [status, setStatus] = useState("");
  const trimmed = name.trim();
  const nameProblem = trimmed !== "" && !BUCKET_NAME_PATTERN.test(trimmed);

  const submit = () => {
    if (!BUCKET_NAME_PATTERN.test(trimmed)) {
      setError(localError("This name cannot be used.", [STORAGE_COPY.bucketName]));
      return;
    }
    setBusy(true);
    setError(null);
    void client
      .createBucket(projectId, { name: trimmed, publicRead, ownedFiles })
      .then((result) => {
        setBusy(false);
        if (!result.ok) {
          setError(result.error);
          return;
        }
        setName("");
        setPublicRead(false);
        setOwnedFiles(false);
        setStatus(`${result.data.bucket.name} is created.`);
        onCreated(result.data.bucket.name);
      });
  };

  return (
    <form
      aria-label="New bucket"
      className="flex min-w-0 flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <label htmlFor={`${id}-name`} className={labelClass}>
        New bucket
      </label>
      <div className="flex flex-wrap gap-2">
        <input
          id={`${id}-name`}
          className={cn(fieldClass, "w-auto min-w-0 flex-1 font-mono")}
          value={name}
          maxLength={48}
          autoComplete="off"
          spellCheck={false}
          aria-invalid={nameProblem}
          aria-describedby={`${id}-hint`}
          onChange={(event) => {
            setName(event.target.value.toLowerCase());
          }}
          placeholder="avatars"
        />
        <button type="submit" className={primaryButton} disabled={busy || trimmed === ""}>
          {busy ? "Creating…" : "Create bucket"}
        </button>
      </div>
      <p
        id={`${id}-hint`}
        className={cn("text-xs", nameProblem ? "text-warning" : "text-text-subtle")}
      >
        {STORAGE_COPY.bucketName}
      </p>
      <SettingToggle
        label="Public read"
        help={STORAGE_COPY.publicRead}
        checked={publicRead}
        disabled={busy}
        onChange={setPublicRead}
      />
      <SettingToggle
        label={STORAGE_COPY.ownedFilesLabel}
        help={STORAGE_COPY.ownedFiles}
        checked={ownedFiles}
        disabled={busy}
        onChange={setOwnedFiles}
      />
      <p role="status" className="sr-only">
        {status}
      </p>
      {error === null ? null : <RequestError error={error} title="The bucket was not created" />}
    </form>
  );
}

function BucketDetail({
  client,
  projectId,
  bucket,
  usage,
  publicBase,
  onChanged,
  onDeleted,
}: {
  client: DataClient;
  projectId: string;
  bucket: BucketView;
  usage: StorageUsage;
  publicBase: string;
  onChanged: () => void;
  onDeleted: () => void;
}) {
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ title: string; error: DataClientError } | null>(null);

  const changeSetting = (change: { publicRead: boolean } | { ownedFiles: boolean }) => {
    setBusy(true);
    setError(null);
    void client.updateBucket(projectId, bucket.name, change).then((result) => {
      setBusy(false);
      if (!result.ok) {
        setError({ title: "The setting was not changed", error: result.error });
        return;
      }
      onChanged();
    });
  };

  const remove = () => {
    setBusy(true);
    setError(null);
    void client.deleteBucket(projectId, bucket.name).then((result) => {
      setBusy(false);
      if (!result.ok) {
        setError({ title: "The bucket was not deleted", error: result.error });
        return;
      }
      onDeleted();
    });
  };

  return (
    <section
      aria-labelledby={`${id}-title`}
      className="flex min-w-0 flex-col gap-4 rounded-lg border border-border px-3 py-3"
    >
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 id={`${id}-title`} className="font-mono text-sm font-medium break-all text-text">
            {bucket.name}
          </h3>
          <span className="font-mono text-2xs text-text-subtle tabular">
            {fileCount(bucket.files)} · {formatBytes(bucket.bytes)}
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          <ConfirmAction
            label="Delete bucket"
            prompt={
              bucket.files === 0
                ? `Delete ${bucket.name}? It holds no files.`
                : `Delete ${bucket.name} and its ${fileCount(bucket.files)}? This cannot be undone.`
            }
            confirmLabel="Delete bucket"
            busy={busy}
            onConfirm={remove}
          />
        </div>
        <SettingToggle
          label="Public read"
          help={STORAGE_COPY.publicRead}
          checked={bucket.publicRead}
          disabled={busy}
          onChange={(publicRead) => {
            changeSetting({ publicRead });
          }}
        />
        <SettingToggle
          label={STORAGE_COPY.ownedFilesLabel}
          help={STORAGE_COPY.ownedFiles}
          checked={bucket.ownedFiles}
          disabled={busy}
          onChange={(ownedFiles) => {
            changeSetting({ ownedFiles });
          }}
        />
        {error === null ? null : <RequestError error={error.error} title={error.title} />}
      </header>
      <FilesSection
        client={client}
        projectId={projectId}
        bucket={bucket}
        usage={usage}
        publicBase={publicBase}
        onChanged={onChanged}
      />
    </section>
  );
}

type FilesState =
  | { kind: "loading" }
  | { kind: "error"; error: DataClientError }
  | { kind: "ready"; files: StoredFileView[] };

interface Uploading {
  index: number;
  total: number;
  name: string;
  bytes: number;
}

function FilesSection({
  client,
  projectId,
  bucket,
  usage,
  publicBase,
  onChanged,
}: {
  client: DataClient;
  projectId: string;
  bucket: BucketView;
  usage: StorageUsage;
  publicBase: string;
  onChanged: () => void;
}) {
  const id = useId();
  const now = useNow(true, 60_000);
  const inputRef = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<FilesState>({ kind: "loading" });
  const [refresh, setRefresh] = useState(0);
  const [uploading, setUploading] = useState<Uploading | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ title: string; error: DataClientError } | null>(null);
  const [status, setStatus] = useState("");
  const bucketName = bucket.name;

  useEffect(() => {
    let active = true;
    void client.listFiles(projectId, bucketName).then((result) => {
      if (!active) return;
      setState(
        result.ok
          ? { kind: "ready", files: result.data.files }
          : { kind: "error", error: result.error },
      );
    });
    return () => {
      active = false;
    };
  }, [client, projectId, bucketName, refresh]);

  const upload = (picked: readonly File[]) => {
    if (picked.length === 0) return;
    const problems: string[] = [];
    const accepted: File[] = [];
    let room = usage.limit - usage.bytes;
    for (const file of picked) {
      if (file.size > usage.fileLimit)
        problems.push(
          `${file.name} is ${formatBytes(file.size)}; a file is at most ${formatBytes(usage.fileLimit)}.`,
        );
      else if (file.size > room)
        problems.push(
          `${file.name} is ${formatBytes(file.size)}; this project has ${formatBytes(Math.max(0, room))} of its ${formatBytes(usage.limit)} left.`,
        );
      else {
        accepted.push(file);
        room -= file.size;
      }
    }
    setError(null);
    setStatus("");
    void (async () => {
      let done = 0;
      for (const [index, file] of accepted.entries()) {
        setUploading({
          index: index + 1,
          total: accepted.length,
          name: file.name,
          bytes: file.size,
        });
        const result = await client.uploadFile(projectId, bucketName, file);
        if (result.ok) done += 1;
        else problems.push(`${file.name}: ${result.error.message}`);
      }
      setUploading(null);
      if (problems.length > 0)
        setError({
          title:
            done === 0
              ? picked.length === 1
                ? "The file was not uploaded"
                : "No files were uploaded"
              : `${String(done)} of ${String(picked.length)} files uploaded`,
          error: localError(
            problems.length === 1
              ? "This file was not uploaded."
              : "These files were not uploaded.",
            problems,
          ),
        });
      if (done > 0) {
        setStatus(`${fileCount(done)} uploaded to ${bucketName}.`);
        setRefresh((count) => count + 1);
        onChanged();
      }
    })();
  };

  const remove = (file: StoredFileView) => {
    setBusy(true);
    setError(null);
    void client.deleteFile(projectId, bucketName, file.id).then((result) => {
      setBusy(false);
      if (!result.ok) {
        setError({ title: `${file.name} was not deleted`, error: result.error });
        return;
      }
      setStatus(`${file.name} is deleted.`);
      setRefresh((count) => count + 1);
      onChanged();
    });
  };

  const working = uploading !== null || busy;

  return (
    <section aria-labelledby={`${id}-files`} className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 id={`${id}-files`}>
          <Eyebrow>Files</Eyebrow>
        </h4>
        <input
          ref={inputRef}
          type="file"
          multiple
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = "";
            upload(files);
          }}
        />
        <button
          type="button"
          className={actionButton}
          disabled={working}
          aria-describedby={`${id}-limits`}
          onClick={() => inputRef.current?.click()}
        >
          {uploading === null ? (
            <Upload className="size-3.5" aria-hidden="true" />
          ) : (
            <RefreshCw className="size-3.5 motion-safe:animate-spin" aria-hidden="true" />
          )}
          {uploading === null ? "Upload files" : "Uploading…"}
        </button>
      </div>
      <p id={`${id}-limits`} className="text-xs text-text-subtle">
        At most {formatBytes(usage.fileLimit)} a file and {formatBytes(usage.limit)} across the
        project.
      </p>
      <p
        aria-live="polite"
        className={cn(
          "text-xs text-text-muted tabular",
          uploading === null && status === "" ? "sr-only" : "",
        )}
      >
        {uploading === null
          ? status
          : `Uploading ${String(uploading.index)} of ${String(uploading.total)}: ${uploading.name} (${formatBytes(uploading.bytes)})…`}
      </p>
      {state.kind === "loading" ? (
        <p role="status" className="text-sm text-text-muted">
          Loading files…
        </p>
      ) : state.kind === "error" ? (
        <div className="flex flex-col gap-2">
          <RequestError error={state.error} title="The files could not be loaded" />
          <button
            type="button"
            className={cn(actionButton, "self-start")}
            onClick={() => {
              setState({ kind: "loading" });
              setRefresh((count) => count + 1);
            }}
          >
            <RefreshCw className="size-3.5" aria-hidden="true" />
            Try again
          </button>
        </div>
      ) : state.files.length === 0 ? (
        <p className="text-sm text-text-muted">{STORAGE_COPY.noFiles}</p>
      ) : (
        <ul
          aria-label={`Files in ${bucketName}`}
          className="flex flex-col divide-y divide-border rounded-lg border border-border"
        >
          {state.files.map((file) => {
            const link = bucket.publicRead ? publicFileUrl(publicBase, bucketName, file.id) : null;
            return (
              <li key={file.id} className="flex min-w-0 flex-col gap-2 px-3 py-2.5">
                <span className="min-w-0 font-mono text-sm break-all text-text">{file.name}</span>
                <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-2xs text-text-subtle">
                  <span className="font-mono break-all">{file.contentType}</span>
                  <span className="font-mono tabular">{formatBytes(file.bytes)}</span>
                  <span title={fullDate(file.createdAt)}>
                    uploaded {relativeTime(file.createdAt, now)}
                  </span>
                  {file.ownerId === null ? (
                    <span>no owner</span>
                  ) : (
                    <span title={file.ownerId}>
                      owner <span className="font-mono">{file.ownerId.slice(0, 8)}</span>
                    </span>
                  )}
                </p>
                {link === null ? null : (
                  <div className="flex min-w-0 flex-col gap-1.5">
                    <code className="min-w-0 rounded-md border border-border bg-surface-2/60 px-2 py-1 font-mono text-2xs break-all text-text select-all">
                      {link}
                    </code>
                    <CopyButton text={link} label="Copy public link" />
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={fileDownloadPath(projectId, bucketName, file.id)}
                    download={file.name}
                    className={actionButton}
                  >
                    <Download className="size-3.5" aria-hidden="true" />
                    Download
                    <span className="sr-only"> {file.name}</span>
                  </a>
                  <ConfirmAction
                    label="Delete"
                    prompt={`Delete ${file.name}? This cannot be undone.`}
                    confirmLabel="Delete file"
                    busy={working}
                    onConfirm={() => {
                      remove(file);
                    }}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {error === null ? null : <RequestError error={error.error} title={error.title} />}
    </section>
  );
}
