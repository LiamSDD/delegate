"use client";

import { useCallback, useEffect, useId, useMemo, useState } from "react";

import {
  createDataClient,
  SIGNUP_MODES,
  type AppInvite,
  type AppUserView,
  type DataClient,
  type DataClientError,
  type SignupMode,
  type UsersOverview,
} from "@/lib/studio/data-client";
import { EmptyState } from "@/components/ui/page";
import { relativeTime } from "@/lib/studio/labels";

import { useNow } from "../run/primitives";
import {
  ConfirmAction,
  panelEmpty,
  RequestError,
  RetentionNotice,
  UsageStat,
  usageShare,
} from "./database-panel";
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
  signupsTitle: "Who can sign up",
  signups: {
    open: "Anyone with the app can create an account.",
    invite: "Only emails you invite below can create an account.",
    closed: "No one can create an account. Existing users still sign in.",
  },
  signupLabels: { open: "Anyone", invite: "Invited emails", closed: "No one" },
  verification:
    "Delegate does not check that people own the email address they sign up with: it has no free way to send mail. Use invited emails to choose who joins.",
  invitesTitle: "Invites",
  inviteHelp:
    "An invite lets that email create an account once. Delegate sends no email, so tell the person to sign up in your app with this address.",
  noInvites: "No open invites.",
  signOut: "Sign out everywhere",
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
      <div role="status" aria-busy="true" className="@container flex min-w-0 flex-col gap-6">
        <span className="sr-only">{USERS_COPY.loading}</span>
        <div aria-hidden="true" className="flex flex-col gap-3">
          <span className="skeleton h-4 w-20" />
          <span className="grid gap-3 @md:grid-cols-[minmax(0,13rem)_minmax(0,1fr)]">
            <span className="card flex flex-col gap-2 p-3">
              <span className="skeleton h-3 w-16" />
              <span className="skeleton h-6 w-12" />
              <span className="skeleton h-1 w-full rounded-full" />
            </span>
            <span className="flex flex-col gap-2 py-1">
              <span className="skeleton h-3 w-full" />
              <span className="skeleton h-3 w-4/5" />
              <span className="skeleton h-3 w-3/5" />
            </span>
          </span>
        </div>
        <div aria-hidden="true" className="flex flex-col gap-3">
          <span className="skeleton h-9 rounded-md" />
          <span className="card flex flex-col divide-y divide-border">
            {[0, 1, 2].map((row) => (
              <span key={row} className="flex items-center justify-between gap-3 px-3 py-3">
                <span className="flex flex-col gap-1.5">
                  <span className="skeleton h-4 w-40 max-w-full" />
                  <span className="skeleton h-3 w-28" />
                </span>
                <span className="skeleton h-8 w-24 shrink-0 rounded-md" />
              </span>
            ))}
          </span>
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
      <div className="flex min-w-0 flex-col gap-3">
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

  return (
    <div className="@container flex min-w-0 flex-col gap-6">
      <RetentionNotice projectId={projectId} expiresAt={overview.expiresAt} />
      <section aria-labelledby="users-count" className="flex min-w-0 flex-col gap-3">
        <h3 id="users-count" className="title-card">
          App users
        </h3>
        <div className="grid min-w-0 gap-3 @md:grid-cols-[minmax(0,13rem)_minmax(0,1fr)] @md:items-start">
          <UsageStat
            label="Accounts"
            value={count.toLocaleString("en-GB")}
            limit={`of ${limit.toLocaleString("en-GB")}`}
            share={usageShare(count, limit)}
          />
          <div className="flex min-w-0 flex-col gap-2 text-xs text-text-muted text-pretty @md:py-1">
            <p>{USERS_COPY.intro}</p>
            <p className="flex items-start gap-2">
              <span
                aria-hidden="true"
                className={
                  overview.resetAvailable
                    ? "dot mt-1.5 size-1.5 text-success"
                    : "dot mt-1.5 size-1.5 text-text-subtle"
                }
              />
              <span>{overview.resetAvailable ? USERS_COPY.resetOn : USERS_COPY.resetOff}</span>
            </p>
          </div>
        </div>
      </section>
      <SignupSection
        client={client}
        projectId={projectId}
        mode={overview.signups}
        invites={overview.invites}
        inviteLimit={overview.limits.invites}
        onChanged={reload}
      />
      {state.refreshError === null ? null : (
        <RequestError error={state.refreshError} title="The latest list could not be loaded" />
      )}
      {count === 0 ? (
        <EmptyState
          className={panelEmpty}
          title={
            <>
              {USERS_COPY.emptyBefore}{" "}
              <code className="rounded-xs bg-surface px-1 py-0.5 font-mono text-xs text-text">
                /auth/signup
              </code>{" "}
              {USERS_COPY.emptyAfter}
            </>
          }
        />
      ) : (
        <UserList client={client} projectId={projectId} users={overview.users} onChanged={reload} />
      )}
    </div>
  );
}

function SignupSection({
  client,
  projectId,
  mode,
  invites,
  inviteLimit,
  onChanged,
}: {
  client: DataClient;
  projectId: string;
  mode: SignupMode;
  invites: readonly AppInvite[];
  inviteLimit: number;
  onChanged: () => void;
}) {
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState("");
  const [error, setError] = useState<{ title: string; error: DataClientError } | null>(null);

  const choose = (next: SignupMode) => {
    if (next === mode) return;
    setBusy(true);
    setError(null);
    void client.setSignups(projectId, next).then((result) => {
      setBusy(false);
      if (!result.ok) {
        setError({ title: "Sign-ups were not changed", error: result.error });
        return;
      }
      onChanged();
    });
  };

  const invite = () => {
    const trimmed = email.trim();
    if (trimmed === "") return;
    setBusy(true);
    setError(null);
    void client.invite(projectId, trimmed).then((result) => {
      setBusy(false);
      if (!result.ok) {
        setError({ title: `${trimmed} was not invited`, error: result.error });
        return;
      }
      setEmail("");
      onChanged();
    });
  };

  const remove = (address: string) => {
    setBusy(true);
    setError(null);
    void client.removeInvite(projectId, address).then((result) => {
      setBusy(false);
      if (!result.ok) {
        setError({ title: `The invite for ${address} was not removed`, error: result.error });
        return;
      }
      onChanged();
    });
  };

  return (
    <section aria-labelledby={`${id}-signups`} className="flex min-w-0 flex-col gap-3">
      <h3 id={`${id}-signups`} className="title-card">
        {USERS_COPY.signupsTitle}
      </h3>
      <div role="group" aria-label={USERS_COPY.signupsTitle} className="segmented self-start">
        {SIGNUP_MODES.map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={mode === option}
            data-state={mode === option ? "active" : undefined}
            disabled={busy}
            className="tab h-7 px-3 text-xs"
            onClick={() => {
              choose(option);
            }}
          >
            {USERS_COPY.signupLabels[option]}
          </button>
        ))}
      </div>
      <p className="text-xs text-text-muted text-pretty">{USERS_COPY.signups[mode]}</p>
      <p className="field-hint text-pretty">{USERS_COPY.verification}</p>
      {mode === "invite" || invites.length > 0 ? (
        <div className="card-muted flex min-w-0 animate-fade-in flex-col gap-2.5 p-3">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h4 className="title-card">{USERS_COPY.invitesTitle}</h4>
            <span className="badge tabular">
              {invites.length} of {inviteLimit}
            </span>
          </div>
          <p className="field-hint text-pretty">{USERS_COPY.inviteHelp}</p>
          {invites.length === 0 ? (
            <p className="text-xs text-text-subtle">{USERS_COPY.noInvites}</p>
          ) : (
            <ul aria-label="Invited emails" className="flex min-w-0 flex-col gap-1">
              {invites.map((entry) => (
                <li
                  key={entry.email}
                  className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-sm"
                >
                  <span className="min-w-0 break-all text-text">{entry.email}</span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    disabled={busy}
                    onClick={() => {
                      remove(entry.email);
                    }}
                  >
                    Remove<span className="sr-only"> the invite for {entry.email}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <form
            className="flex min-w-0 flex-wrap gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              invite();
            }}
          >
            <label htmlFor={`${id}-invite`} className="sr-only">
              Email to invite
            </label>
            <input
              id={`${id}-invite`}
              type="email"
              className="field w-auto min-w-48 flex-1"
              value={email}
              autoComplete="off"
              placeholder="name@example.com"
              onChange={(event) => {
                setEmail(event.target.value);
              }}
            />
            <button
              type="submit"
              className="btn btn-secondary"
              disabled={busy || email.trim() === "" || invites.length >= inviteLimit}
            >
              {busy ? "Saving…" : "Invite"}
            </button>
          </form>
        </div>
      ) : null}
      {error === null ? null : <RequestError error={error.error} title={error.title} />}
    </section>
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

  const signOut = (user: AppUserView) => {
    setBusy(user.id);
    setError(null);
    void client.signOutUser(projectId, user.id).then((result) => {
      setBusy(null);
      if (!result.ok) {
        setError({ title: `${user.email} was not signed out`, error: result.error });
        return;
      }
      setStatus(
        result.data.ended === 0
          ? `${user.email} had no open sessions.`
          : `${user.email} is signed out of ${String(result.data.ended)} ${result.data.ended === 1 ? "session" : "sessions"}.`,
      );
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
        <EmptyState className={panelEmpty} title={USERS_COPY.noMatch} />
      ) : (
        <ul
          aria-label="App users"
          className="card stagger flex min-w-0 flex-col divide-y divide-border overflow-hidden"
        >
          {shown.map((user) => (
            <li
              key={user.id}
              className="flex min-w-0 flex-col gap-2 px-3 py-2.5 @sm:flex-row @sm:items-center @sm:justify-between @sm:gap-3"
            >
              <div className="flex min-w-0 flex-col gap-1">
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
                <p className="flex flex-wrap gap-x-1.5 gap-y-0.5 text-xs text-text-subtle">
                  <span title={fullDate(user.createdAt)}>joined {shortDate(user.createdAt)}</span>
                  <span aria-hidden="true">·</span>
                  <span
                    title={user.lastSignInAt === null ? undefined : fullDate(user.lastSignInAt)}
                  >
                    {user.lastSignInAt === null
                      ? "never signed in"
                      : `last signed in ${relativeTime(user.lastSignInAt, now)}`}
                  </span>
                </p>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={busy !== null}
                  aria-describedby={user.disabled ? undefined : `${id}-disable`}
                  onClick={() => {
                    setDisabled(user, !user.disabled);
                  }}
                >
                  {busy === user.id ? "Saving…" : user.disabled ? "Enable" : "Disable"}
                  <span className="sr-only"> {user.email}</span>
                </button>
                {user.disabled ? null : (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={busy !== null}
                    onClick={() => {
                      signOut(user);
                    }}
                  >
                    {USERS_COPY.signOut}
                    <span className="sr-only"> {user.email}</span>
                  </button>
                )}
                <ConfirmAction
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
      <p
        role="status"
        aria-live="polite"
        className={status === "" ? "sr-only" : "text-xs text-text-muted"}
      >
        {status}
      </p>
      {error === null ? null : <RequestError error={error.error} title={error.title} />}
    </section>
  );
}
