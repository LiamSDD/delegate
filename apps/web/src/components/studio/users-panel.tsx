"use client";

import { useCallback, useEffect, useId, useMemo, useState } from "react";

import {
  createDataClient,
  type AppUserView,
  type DataClient,
  type DataClientError,
  type UsersOverview,
} from "@/lib/studio/data-client";
import { relativeTime } from "@/lib/studio/labels";
import { cn } from "@/lib/utils";

import { useNow } from "../run/primitives";
import { ConfirmAction, RequestError } from "./database-panel";
import { StudioNotice } from "./notice";

export const USERS_COPY = {
  loading: "Loading app users…",
  unavailable: "App users are not available on this deployment.",
  intro:
    "People who have an account in this project's app. They sign in with an email and a password; Delegate keeps only a hash of each password.",
  emptyBefore:
    "No app users yet. Someone appears here once they sign up from the project's app through",
  emptyAfter: "on the Data API.",
  resetOff:
    "Password reset emails need the Resend integration. Connect Resend in the Integrations tab to send them.",
  resetOn: "Password reset emails are sent through Resend.",
  disabledHelp: "A disabled user cannot sign in, and their existing sessions stop working.",
  noMatch: "No app users match this search.",
} as const;

type PanelState =
  | { kind: "loading" }
  | { kind: "error"; error: DataClientError }
  | { kind: "ready"; overview: UsersOverview; refreshError: DataClientError | null };

function shortDate(iso: string): string {
  const at = new Date(iso);
  return Number.isNaN(at.getTime())
    ? iso
    : at.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

function fullDate(iso: string): string {
  const at = new Date(iso);
  return Number.isNaN(at.getTime())
    ? iso
    : at.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
}

export function UsersPanel({ projectId }: { projectId: string }) {
  const client = useMemo(() => createDataClient(), []);
  const [state, setState] = useState<PanelState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    void client.users(projectId).then((result) => {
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
    void client.users(projectId).then((result) => {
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
      <div role="status" aria-busy="true" className="flex flex-col gap-6">
        <span className="sr-only">{USERS_COPY.loading}</span>
        <div aria-hidden="true" className="flex flex-col gap-2">
          <span className="flex justify-between gap-3">
            <span className="skeleton h-4 w-20" />
            <span className="skeleton h-4 w-16" />
          </span>
          <span className="skeleton h-1 w-full" />
          <span className="skeleton h-3 w-full" />
          <span className="skeleton h-3 w-3/4" />
        </div>
        <div aria-hidden="true" className="flex flex-col gap-3">
          <span className="skeleton h-9" />
          <span className="skeleton h-32 rounded-lg" />
        </div>
      </div>
    );

  if (state.kind === "error") {
    if (state.error.code === "not_available")
      return (
        <StudioNotice role="status" title="Not available here">
          {USERS_COPY.unavailable}
        </StudioNotice>
      );
    return (
      <div className="flex flex-col gap-3">
        <RequestError error={state.error} title="App users could not be loaded" />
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
  const count = overview.users.length;
  const limit = overview.limits.users;
  const share = limit <= 0 ? 0 : Math.min(100, (count / limit) * 100);

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <section aria-labelledby="users-count" className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-3">
          <h3 id="users-count" className="text-sm font-medium text-text">
            App users
          </h3>
          <p className="text-xs text-text tabular">
            {count.toLocaleString("en-GB")} of {limit.toLocaleString("en-GB")}
          </p>
        </div>
        <div aria-hidden="true" className="h-1 overflow-hidden rounded-xs bg-surface-2">
          <div
            className={cn("h-full rounded-xs", share >= 90 ? "bg-warning" : "bg-accent")}
            style={{ width: `${String(share)}%` }}
          />
        </div>
        <p className="mt-1 text-xs text-text-muted text-pretty">{USERS_COPY.intro}</p>
        <p className="text-xs text-text-muted text-pretty">
          {overview.resetAvailable ? USERS_COPY.resetOn : USERS_COPY.resetOff}
        </p>
      </section>
      {state.refreshError === null ? null : (
        <RequestError error={state.refreshError} title="The latest list could not be loaded" />
      )}
      {count === 0 ? (
        <p className="rounded-lg border border-dashed border-border p-4 text-sm text-text-muted text-pretty">
          {USERS_COPY.emptyBefore}{" "}
          <code className="rounded-xs bg-surface-2 px-1 py-0.5 font-mono text-xs text-text">
            /auth/signup
          </code>{" "}
          {USERS_COPY.emptyAfter}
        </p>
      ) : (
        <UserList client={client} projectId={projectId} users={overview.users} onChanged={reload} />
      )}
    </div>
  );
}

function UserList({
  client,
  projectId,
  users,
  onChanged,
}: {
  client: DataClient;
  projectId: string;
  users: readonly AppUserView[];
  onChanged: () => void;
}) {
  const id = useId();
  const now = useNow(true, 60_000);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ title: string; error: DataClientError } | null>(null);
  const [status, setStatus] = useState("");
  const needle = search.trim().toLowerCase();
  const shown =
    needle === "" ? users : users.filter((user) => user.email.toLowerCase().includes(needle));

  const setDisabled = (user: AppUserView, disabled: boolean) => {
    setBusy(user.id);
    setError(null);
    void client.setUserDisabled(projectId, user.id, disabled).then((result) => {
      setBusy(null);
      if (!result.ok) {
        setError({
          title: `${user.email} was not ${disabled ? "disabled" : "enabled"}`,
          error: result.error,
        });
        return;
      }
      setStatus(disabled ? `${user.email} is disabled.` : `${user.email} can sign in again.`);
      onChanged();
    });
  };

  const remove = (user: AppUserView) => {
    setBusy(user.id);
    setError(null);
    void client.deleteUser(projectId, user.id).then((result) => {
      setBusy(null);
      if (!result.ok) {
        setError({ title: `${user.email} was not deleted`, error: result.error });
        return;
      }
      setStatus(`${user.email} is deleted, with the rows and files they owned.`);
      onChanged();
    });
  };

  return (
    <section aria-labelledby={`${id}-list`} className="flex min-w-0 flex-col gap-3">
      <h3 id={`${id}-list`} className="sr-only">
        App user accounts
      </h3>
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-search`} className="field-label">
          Find by email
        </label>
        <input
          id={`${id}-search`}
          type="search"
          className="field"
          value={search}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => {
            setSearch(event.target.value);
          }}
        />
      </div>
      {shown.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border p-4 text-sm text-text-muted text-pretty">
          {USERS_COPY.noMatch}
        </p>
      ) : (
        <ul
          aria-label="App users"
          className="card flex min-w-0 flex-col divide-y divide-border overflow-hidden"
        >
          {shown.map((user) => (
            <li key={user.id} className="flex min-w-0 flex-col gap-1 px-3 py-2">
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <span className="min-w-0 text-sm font-medium break-all text-text">
                  {user.email}
                </span>
                {user.disabled ? (
                  <span className="badge badge-warning">disabled</span>
                ) : (
                  <span className="badge badge-success">active</span>
                )}
              </div>
              <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-text-subtle">
                <span title={fullDate(user.createdAt)}>joined {shortDate(user.createdAt)}</span>
                <span title={user.lastSignInAt === null ? undefined : fullDate(user.lastSignInAt)}>
                  {user.lastSignInAt === null
                    ? "never signed in"
                    : `last signed in ${relativeTime(user.lastSignInAt, now)}`}
                </span>
              </p>
              <div className="mt-1 flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  className="btn btn-ghost btn-xs"
                  disabled={busy !== null}
                  aria-describedby={user.disabled ? undefined : `${id}-disable`}
                  onClick={() => {
                    setDisabled(user, !user.disabled);
                  }}
                >
                  {busy === user.id ? "Saving…" : user.disabled ? "Enable" : "Disable"}
                  <span className="sr-only"> {user.email}</span>
                </button>
                <ConfirmAction
                  compact
                  label="Delete"
                  prompt={`Delete ${user.email}? Their account and every row and file they own are deleted. This cannot be undone.`}
                  confirmLabel="Delete user"
                  busy={busy !== null}
                  onConfirm={() => {
                    remove(user);
                  }}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
      <p id={`${id}-disable`} className="field-hint text-pretty">
        {USERS_COPY.disabledHelp}
      </p>
      <p role="status" aria-live="polite" className="sr-only">
        {status}
      </p>
      {error === null ? null : <RequestError error={error.error} title={error.title} />}
    </section>
  );
}
