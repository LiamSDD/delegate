"use client";

import { RefreshCw, Upload } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";

import { EmptyState, Stat } from "@/components/ui/page";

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

import { useNow } from "../run/primitives";
import {
  ConfirmAction,
  CopyButton,
  localError,
  PanelHeading,
  panelEmpty,
  RequestError,
  RetentionNotice,
  SettingToggle,
  tileButton,
  UsageStat,
  usageShare,
} from "./database-panel";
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

const listCard = "card flex min-w-0 flex-col divide-y divide-border overflow-hidden";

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
      <div role="status" aria-busy="true" className="@container flex min-w-0 flex-col gap-6">
        <span className="sr-only">{STORAGE_COPY.loading}</span>
        <div aria-hidden="true" className="flex flex-col gap-3">
          <span className="skeleton h-4 w-16" />
          <span className="grid grid-cols-2 gap-2">
            {[0, 1].map((tile) => (
              <span key={tile} className="card flex flex-col gap-2 p-3">
                <span className="skeleton h-3 w-14" />
                <span className="skeleton h-6 w-20" />
                <span className="skeleton h-1 w-full rounded-full" />
              </span>
            ))}
          </span>
        </div>
        <div aria-hidden="true" className="flex flex-col gap-3">
          <span className="skeleton h-4 w-24" />
          <span className="grid gap-2 @md:grid-cols-2">
            {[0, 1].map((tile) => (
              <span key={tile} className="card flex flex-col gap-2 p-3">
                <span className="skeleton h-4 w-24" />
                <span className="skeleton h-3 w-32 max-w-full" />
              </span>
            ))}
          </span>
          <span className="skeleton h-9 rounded-md" />
        </div>
      </div>
    );

  if (state.kind === "error") {
    if (state.error.code === "not_available")
      return (
        <StudioNotice role="status" title="Not available here">
          {STORAGE_COPY.unavailable}
        </StudioNotice>
      );
    return (
      <div className="flex min-w-0 flex-col gap-3">
        <RequestError error={state.error} title="Storage could not be loaded" />
        <button
          type="button"
          className="btn btn-secondary btn-sm self-start"
          onClick={() => {
            setState({ kind: "loading" });
            setAttempt((count) => count + 1);
          }}
        >
          Try again
        </button>
      </div>
    );
  }

  const { overview } = state;
  const current =
    overview.buckets.find((bucket) => bucket.name === selected) ?? overview.buckets[0] ?? null;

  return (
    <div className="@container flex min-w-0 flex-col gap-6">
      <RetentionNotice projectId={projectId} expiresAt={overview.expiresAt} />
      <UsageSummary usage={overview.usage} />
      {state.refreshError === null ? null : (
        <RequestError error={state.refreshError} title="The latest figures could not be loaded" />
      )}
      <section aria-labelledby="storage-buckets" className="flex min-w-0 flex-col gap-3">
        <PanelHeading
          id="storage-buckets"
          title="Buckets"
          count={overview.buckets.length.toLocaleString("en-GB")}
          description={STORAGE_COPY.intro}
        />
        {overview.buckets.length === 0 ? (
          <EmptyState title={STORAGE_COPY.noBuckets} className={panelEmpty} />
        ) : (
          <ul className="stagger grid min-w-0 gap-2 @md:grid-cols-2">
            {overview.buckets.map((bucket) => {
              const active = bucket.id === current?.id;
              return (
                <li key={bucket.id} className="min-w-0">
                  <button
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setSelected(bucket.name);
                    }}
                    className={tileButton}
                  >
                    <span className="max-w-full min-w-0 font-mono text-sm break-all text-text">
                      {bucket.name}
                    </span>
                    {bucket.publicRead || bucket.ownedFiles ? (
                      <span className="flex flex-wrap gap-1">
                        {bucket.publicRead ? (
                          <span className="badge badge-accent">public read</span>
                        ) : null}
                        {bucket.ownedFiles ? <span className="badge">owned files</span> : null}
                      </span>
                    ) : null}
                    <span className="text-xs text-text-subtle tabular">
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
  return (
    <section aria-labelledby="storage-usage" className="flex min-w-0 flex-col gap-3">
      <h3 id="storage-usage" className="title-card">
        Usage
      </h3>
      <div className="grid min-w-0 grid-cols-2 gap-2">
        <UsageStat
          label="Storage"
          value={formatBytes(usage.bytes)}
          limit={`of ${formatBytes(usage.limit)}`}
          share={usageShare(usage.bytes, usage.limit)}
        />
        <Stat
          className="p-3"
          label="Files"
          value={usage.files.toLocaleString("en-GB")}
          hint={`at most ${formatBytes(usage.fileLimit)} each`}
        />
      </div>
    </section>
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
      className="card-muted flex min-w-0 flex-col gap-1.5 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <label htmlFor={`${id}-name`} className="field-label">
        New bucket
      </label>
      <div className="flex min-w-0 flex-wrap gap-2">
        <input
          id={`${id}-name`}
          className="field w-auto min-w-40 flex-1 font-mono"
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
        <button type="submit" className="btn btn-secondary" disabled={busy || trimmed === ""}>
          {busy ? "Creating…" : "Create bucket"}
        </button>
      </div>
      <p id={`${id}-hint`} className={cn("field-hint", nameProblem ? "text-warning" : "")}>
        {STORAGE_COPY.bucketName}
      </p>
      <div className="mt-1.5 grid min-w-0 gap-2 @md:grid-cols-2">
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
      </div>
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
    <section aria-labelledby={`${id}-title`} className="card flex min-w-0 animate-fade-in flex-col">
      <header className="flex min-w-0 flex-col gap-3 p-3 @sm:p-4">
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-2">
          <div className="flex min-w-0 flex-1 basis-40 flex-col gap-0.5">
            <h3
              id={`${id}-title`}
              className="min-w-0 font-mono text-base font-medium break-all text-text"
            >
              {bucket.name}
            </h3>
            <span className="text-xs text-text-subtle tabular">
              {fileCount(bucket.files)} · {formatBytes(bucket.bytes)}
            </span>
          </div>
          <div className="flex max-w-full flex-wrap items-center gap-2">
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
        </div>
        <div className="grid min-w-0 gap-2 @md:grid-cols-2">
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
        </div>
        {error === null ? null : <RequestError error={error.error} title={error.title} />}
      </header>
      <div className="border-t border-border p-3 @sm:p-4">
        <FilesSection
          client={client}
          projectId={projectId}
          bucket={bucket}
          usage={usage}
          publicBase={publicBase}
          onChanged={onChanged}
        />
      </div>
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
    <section aria-labelledby={`${id}-files`} className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-48 flex-col gap-1">
          <h4 id={`${id}-files`} className="title-card">
            Files
          </h4>
          <p id={`${id}-limits`} className="text-xs text-text-muted text-pretty">
            At most {formatBytes(usage.fileLimit)} a file and {formatBytes(usage.limit)} across the
            project.
          </p>
        </div>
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
          className="btn btn-secondary btn-sm"
          disabled={working}
          aria-describedby={`${id}-limits`}
          onClick={() => inputRef.current?.click()}
        >
          {uploading === null ? (
            <Upload aria-hidden="true" />
          ) : (
            <RefreshCw className="motion-safe:animate-spin" aria-hidden="true" />
          )}
          {uploading === null ? "Upload files" : "Uploading…"}
        </button>
      </div>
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
        <div role="status" aria-busy="true" className={listCard}>
          <span className="sr-only">Loading files…</span>
          {[0, 1].map((row) => (
            <span key={row} aria-hidden="true" className="flex flex-col gap-2 px-3 py-3">
              <span className="skeleton h-4 w-40 max-w-full" />
              <span className="skeleton h-3 w-56 max-w-full" />
            </span>
          ))}
        </div>
      ) : state.kind === "error" ? (
        <div className="flex flex-col gap-3">
          <RequestError error={state.error} title="The files could not be loaded" />
          <button
            type="button"
            className="btn btn-secondary btn-sm self-start"
            onClick={() => {
              setState({ kind: "loading" });
              setRefresh((count) => count + 1);
            }}
          >
            Try again
          </button>
        </div>
      ) : state.files.length === 0 ? (
        <EmptyState title={STORAGE_COPY.noFiles} className={panelEmpty} />
      ) : (
        <ul aria-label={`Files in ${bucketName}`} className={cn(listCard, "stagger")}>
          {state.files.map((file) => {
            const link = bucket.publicRead ? publicFileUrl(publicBase, bucketName, file.id) : null;
            return (
              <li key={file.id} className="flex min-w-0 flex-col gap-2 px-3 py-2.5">
                <div className="flex min-w-0 flex-col gap-2 @sm:flex-row @sm:items-start @sm:justify-between @sm:gap-3">
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className="min-w-0 text-sm font-medium break-all text-text">
                      {file.name}
                    </span>
                    <p className="flex flex-wrap gap-x-1.5 gap-y-0.5 text-xs text-text-subtle">
                      <span className="break-all">{file.contentType}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular">{formatBytes(file.bytes)}</span>
                      <span aria-hidden="true">·</span>
                      <span title={fullDate(file.createdAt)}>
                        uploaded {relativeTime(file.createdAt, now)}
                      </span>
                      <span aria-hidden="true">·</span>
                      {file.ownerId === null ? (
                        <span>no owner</span>
                      ) : (
                        <span title={file.ownerId}>
                          owner <span className="font-mono">{file.ownerId.slice(0, 8)}</span>
                        </span>
                      )}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    <a
                      href={fileDownloadPath(projectId, bucketName, file.id)}
                      download={file.name}
                      className="btn btn-secondary btn-sm"
                    >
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
                </div>
                {link === null ? null : (
                  <div className="flex min-w-0 flex-col gap-2 @sm:flex-row @sm:items-start">
                    <code className="code-block block min-w-0 py-1.5 text-xs break-all whitespace-pre-wrap select-all @sm:flex-1">
                      {link}
                    </code>
                    <CopyButton text={link} label="Copy public link" />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {error === null ? null : <RequestError error={error.error} title={error.title} />}
    </section>
  );
}
