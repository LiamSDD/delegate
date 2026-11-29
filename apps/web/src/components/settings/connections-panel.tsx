"use client";

import { useState, type SyntheticEvent } from "react";

import { clientSnippets, type ClientSnippet } from "@/lib/connection-snippets";
import type { ConnectionsOverview } from "@/server/connections-api";

import { callout, checkboxClass, SettingsSection as Section } from "./section";

type Connector = ConnectionsOverview["connectors"][number];
type Token = ConnectionsOverview["tokens"][number];

const dateFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" });

async function send(path: string, method: string, body?: unknown): Promise<unknown> {
  const response = await fetch(path, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      typeof json === "object" &&
      json !== null &&
      "error" in json &&
      typeof json.error === "object" &&
      json.error !== null &&
      "message" in json.error &&
      typeof json.error.message === "string"
        ? json.error.message
        : `Request failed (${response.status})`;
    throw new Error(message);
  }
  return json;
}

async function reload(): Promise<ConnectionsOverview> {
  return (await send("/api/settings/connections", "GET")) as ConnectionsOverview;
}

function ErrorLine({ message }: { message: string | null }) {
  return message === null ? null : (
    <p role="alert" className={callout.danger}>
      {message}
    </p>
  );
}

function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-secondary btn-sm"
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => {
            setCopied(false);
          }, 1500);
        });
      }}
    >
      {copied ? "Copied" : label}
    </button>
  );
}

function Snippets({ snippets }: { snippets: ClientSnippet[] }) {
  const [active, setActive] = useState<ClientSnippet["id"]>("claude-code");
  const current = snippets.find((snippet) => snippet.id === active) ?? snippets[0];
  if (current === undefined) return null;
  return (
    <div className="card flex min-w-0 flex-col">
      <div
        role="tablist"
        aria-label="MCP client"
        className="flex flex-wrap gap-1 border-b border-border p-2"
      >
        {snippets.map((snippet) => (
          <button
            key={snippet.id}
            type="button"
            role="tab"
            aria-selected={snippet.id === current.id}
            onClick={() => {
              setActive(snippet.id);
            }}
            className="tab"
          >
            {snippet.client}
          </button>
        ))}
      </div>
      <div role="tabpanel" className="flex min-w-0 flex-col gap-3 p-4">
        <div className="flex items-center justify-between gap-4">
          <p className="min-w-0 text-sm text-text-muted">{current.where}</p>
          <CopyButton text={current.code} />
        </div>
        <pre className="overflow-x-auto rounded-md bg-surface-2 p-3 font-mono text-xs leading-relaxed text-text">
          {current.code}
        </pre>
        <p className="field-hint">Format checked against {current.verifiedAgainst}</p>
      </div>
    </div>
  );
}

function TokenRow({ token, onRevoke }: { token: Token; onRevoke: (id: string) => void }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3 last:border-b-0">
      <div className="flex min-w-0 flex-col gap-0.5">
        <p className="min-w-0 text-sm font-medium break-words text-text">
          {token.name}{" "}
          <span className="font-mono text-xs font-normal text-text-subtle">{token.prefix}…</span>
        </p>
        <p className="text-xs text-text-subtle tabular">
          created {dateFormat.format(new Date(token.createdAt))} ·{" "}
          {token.lastUsedAt === null
            ? "never used"
            : `last used ${dateFormat.format(new Date(token.lastUsedAt))}`}
        </p>
      </div>
      {token.revokedAt === null ? (
        <button
          type="button"
          className="btn btn-danger-ghost btn-sm"
          onClick={() => {
            onRevoke(token.id);
          }}
        >
          Revoke
        </button>
      ) : (
        <span className="badge badge-danger">revoked</span>
      )}
    </li>
  );
}

function ConnectorCard({
  connector,
  preapproved,
  changed,
  onTogglePreapproval,
  onRefresh,
  onDelete,
  busy,
}: {
  connector: Connector;
  preapproved: readonly string[];
  changed: readonly string[];
  onTogglePreapproval: (tool: string, on: boolean) => void;
  onRefresh: () => void;
  onDelete: () => void;
  busy: boolean;
}) {
  return (
    <li className="flex min-w-0 flex-col gap-3 border-b border-border p-4 last:border-b-0">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <p className="font-mono text-sm break-all text-text">{connector.name}</p>
          <p className="truncate text-xs text-text-subtle">
            <span className="font-mono">{connector.url}</span> ·{" "}
            {connector.hasSecret
              ? `${connector.authHeaderName ?? "secret"} (encrypted)`
              : "no secret"}
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onRefresh}
            disabled={busy}
          >
            Refresh tools
          </button>
          <button
            type="button"
            className="btn btn-danger-ghost btn-sm"
            onClick={onDelete}
            disabled={busy}
          >
            Remove
          </button>
        </div>
      </div>
      <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
        {connector.tools.map((tool) => {
          const fullName = `mcp__${connector.name}__${tool.name.replace(/[^A-Za-z0-9_-]/g, "_")}`;
          return (
            <li
              key={tool.name}
              className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2 text-sm"
            >
              <code className="min-w-0 font-mono text-xs break-all text-text">{tool.name}</code>
              {tool.withheld ? (
                <span className="badge badge-danger">
                  withheld: description addresses the model
                </span>
              ) : tool.readOnly ? (
                <span className="badge badge-success">read-only · runs under policy</span>
              ) : (
                <label className="flex min-w-0 flex-wrap items-center gap-2 text-text-muted">
                  <span className="badge badge-warning">side effects · asks for approval</span>
                  <input
                    type="checkbox"
                    checked={preapproved.includes(fullName)}
                    disabled={busy}
                    onChange={(event) => {
                      onTogglePreapproval(fullName, event.target.checked);
                    }}
                    className={checkboxClass}
                  />
                  <span className="text-xs">
                    {changed.includes(fullName)
                      ? "changed since approved: review and pre-approve again"
                      : "pre-approve for automatic use"}
                  </span>
                </label>
              )}
              {tool.description === "" ? null : (
                <span className="w-full text-xs break-words text-text-subtle">
                  {tool.description}
                </span>
              )}
            </li>
          );
        })}
        {connector.tools.length === 0 ? (
          <li className="px-3 py-2 text-sm text-text-subtle">This server lists no tools.</li>
        ) : null}
      </ul>
    </li>
  );
}

export function ConnectionsPanel({
  initial,
  origin,
}: {
  initial: ConnectionsOverview;
  origin: string;
}) {
  const [overview, setOverview] = useState(initial);
  const [freshToken, setFreshToken] = useState<string | null>(null);
  const [tokenName, setTokenName] = useState("");
  const [error, setError] = useState<{ section: string; message: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [connectorForm, setConnectorForm] = useState({
    name: "",
    url: "",
    authType: "none" as "none" | "bearer" | "header",
    headerName: "",
    secret: "",
  });

  const run = async (section: string, action: () => Promise<void>) => {
    setBusy(section);
    setError(null);
    try {
      await action();
      setOverview(await reload());
    } catch (failure) {
      setError({ section, message: failure instanceof Error ? failure.message : "Failed" });
    } finally {
      setBusy(null);
    }
  };

  const errorFor = (section: string) => (error?.section === section ? error.message : null);

  const createToken = (event: SyntheticEvent) => {
    event.preventDefault();
    void run("tokens", async () => {
      const created = (await send("/api/settings/tokens", "POST", {
        name: tokenName.trim() || "MCP client",
      })) as { token: string };
      setFreshToken(created.token);
      setTokenName("");
    });
  };

  const addConnector = (event: SyntheticEvent) => {
    event.preventDefault();
    const { name, url, authType, headerName, secret } = connectorForm;
    void run("connectors", async () => {
      await send("/api/settings/connectors", "POST", {
        name,
        url,
        ...(authType === "bearer" ? { auth: { type: "bearer", token: secret } } : {}),
        ...(authType === "header"
          ? { auth: { type: "header", name: headerName, value: secret } }
          : {}),
      });
      setConnectorForm({ name: "", url: "", authType: "none", headerName: "", secret: "" });
    });
  };

  const setPreapproval = (tool: string, on: boolean) => {
    const current = overview.automation.preapprovedTools;
    const next = on ? [...new Set([...current, tool])] : current.filter((name) => name !== tool);
    void run("connectors", async () => {
      await send("/api/settings/automation", "PUT", { preapprovedTools: next });
    });
  };

  return (
    <div className="flex min-w-0 flex-col gap-8">
      <Section
        id="mcp-server"
        title="Use Delegate from Claude Code, Codex or any MCP client"
        lede="Create an API token for this workspace, then add Delegate as a remote MCP server. Runs started from your terminal appear live here. Tokens are shown once, stored only as a SHA-256 hash, and can be revoked at any time."
      >
        <form onSubmit={createToken} className="flex max-w-xl flex-wrap items-end gap-3">
          <label className="flex min-w-48 flex-1 flex-col gap-1.5">
            <span className="field-label">Token name</span>
            <input
              className="field"
              value={tokenName}
              maxLength={80}
              placeholder="e.g. Claude Code on my laptop"
              onChange={(event) => {
                setTokenName(event.target.value);
              }}
            />
          </label>
          <button type="submit" className="btn btn-primary" disabled={busy === "tokens"}>
            Create token
          </button>
        </form>
        <ErrorLine message={errorFor("tokens")} />
        {freshToken === null ? null : (
          <div className="flex min-w-0 flex-col gap-3 rounded-lg border border-accent/30 bg-accent-soft p-4">
            <p className="text-sm font-medium text-text">
              Copy this token now. Delegate does not store it and cannot show it again.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <code className="min-w-0 flex-1 overflow-x-auto rounded-md border border-border bg-surface px-3 py-2 font-mono text-xs break-all text-text">
                {freshToken}
              </code>
              <CopyButton text={freshToken} label="Copy token" />
            </div>
          </div>
        )}
        <Snippets snippets={clientSnippets(origin, freshToken ?? undefined)} />
        {overview.tokens.length === 0 ? null : (
          <ul className="card flex flex-col">
            {overview.tokens.map((token) => (
              <TokenRow
                key={token.id}
                token={token}
                onRevoke={(id) => {
                  void run("tokens", async () => {
                    await send(`/api/settings/tokens/${id}`, "DELETE");
                  });
                }}
              />
            ))}
          </ul>
        )}
      </Section>

      <Section
        id="connectors"
        title="Your MCP servers"
        lede="Add remote MCP servers (Streamable HTTP). Delegate lists their tools on connect. Read-only tools run under your policies; every other tool asks for approval unless you pre-approve it here. Tool output is read by the quarantined reader, never passed raw to an agent."
      >
        {overview.encryptionConfigured ? null : (
          <p className={callout.warning}>
            DELEGATE_ENCRYPTION_KEY is not set on this deployment, so connectors that need a secret
            cannot be added. Servers without credentials still work.
          </p>
        )}
        <form onSubmit={addConnector} className="card grid grid-cols-1 gap-4 p-4 md:grid-cols-2">
          <label className="flex min-w-0 flex-col gap-1.5">
            <span className="field-label">Name</span>
            <input
              className="field"
              required
              pattern="[a-z0-9][a-z0-9-]{0,31}"
              placeholder="tickets"
              value={connectorForm.name}
              onChange={(event) => {
                setConnectorForm({ ...connectorForm, name: event.target.value });
              }}
            />
          </label>
          <label className="flex min-w-0 flex-col gap-1.5">
            <span className="field-label">Server URL</span>
            <input
              className="field"
              required
              type="url"
              placeholder="https://mcp.example.com/mcp"
              value={connectorForm.url}
              onChange={(event) => {
                setConnectorForm({ ...connectorForm, url: event.target.value });
              }}
            />
          </label>
          <label className="flex min-w-0 flex-col gap-1.5">
            <span className="field-label">Credentials</span>
            <select
              className="field"
              value={connectorForm.authType}
              onChange={(event) => {
                const authType = event.target.value;
                if (authType === "none" || authType === "bearer" || authType === "header")
                  setConnectorForm({ ...connectorForm, authType });
              }}
            >
              <option value="none">None</option>
              <option value="bearer">Bearer token</option>
              <option value="header">Custom header</option>
            </select>
          </label>
          {connectorForm.authType === "none" ? (
            <div aria-hidden="true" />
          ) : (
            <div className="flex min-w-0 gap-3">
              {connectorForm.authType === "header" ? (
                <label className="flex w-36 shrink-0 flex-col gap-1.5">
                  <span className="field-label">Header</span>
                  <input
                    className="field"
                    required
                    placeholder="X-Api-Key"
                    value={connectorForm.headerName}
                    onChange={(event) => {
                      setConnectorForm({ ...connectorForm, headerName: event.target.value });
                    }}
                  />
                </label>
              ) : null}
              <label className="flex min-w-0 flex-1 flex-col gap-1.5">
                <span className="field-label">Secret (encrypted at rest)</span>
                <input
                  className="field"
                  required
                  type="password"
                  autoComplete="off"
                  value={connectorForm.secret}
                  onChange={(event) => {
                    setConnectorForm({ ...connectorForm, secret: event.target.value });
                  }}
                />
              </label>
            </div>
          )}
          <div className="border-t border-border pt-4 md:col-span-2">
            <button type="submit" className="btn btn-primary" disabled={busy === "connectors"}>
              {busy === "connectors" ? "Connecting…" : "Connect and list tools"}
            </button>
          </div>
        </form>
        <ErrorLine message={errorFor("connectors")} />
        {overview.connectors.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border-strong p-4 text-sm text-text-muted">
            No MCP servers connected yet.
          </p>
        ) : (
          <ul className="card flex flex-col">
            {overview.connectors.map((connector) => (
              <ConnectorCard
                key={connector.id}
                connector={connector}
                preapproved={overview.automation.preapprovedTools}
                changed={overview.automation.changedTools}
                busy={busy === "connectors"}
                onTogglePreapproval={setPreapproval}
                onRefresh={() => {
                  void run("connectors", async () => {
                    await send(`/api/settings/connectors/${connector.id}`, "POST");
                  });
                }}
                onDelete={() => {
                  void run("connectors", async () => {
                    await send(`/api/settings/connectors/${connector.id}`, "DELETE");
                  });
                }}
              />
            ))}
          </ul>
        )}
      </Section>

      <Section
        id="github"
        title="GitHub"
        lede="Authorize the Delegate GitHub App, then install it on the repositories it may open pull requests on. Delegate verifies with GitHub that you can access the installation before linking it to this workspace, and does not keep your GitHub user token."
      >
        {overview.github.configured ? (
          <div className="flex flex-wrap gap-3">
            <a href="/api/github/connect" className="btn btn-primary">
              Connect GitHub
            </a>
            {overview.github.installUrl === null ? null : (
              <a href={overview.github.installUrl} className="btn btn-secondary">
                Install on repositories
              </a>
            )}
          </div>
        ) : (
          <p className="max-w-2xl text-sm text-text-muted text-pretty">
            This deployment has no GitHub App configured (GITHUB_APP_CLIENT_ID,
            GITHUB_APP_CLIENT_SECRET, GITHUB_APP_SLUG). Pull requests fall back to downloadable
            patches.
          </p>
        )}
        <ErrorLine message={errorFor("github")} />
        {overview.github.installations.length === 0 ? null : (
          <ul className="card flex flex-col">
            {overview.github.installations.map((installation) => (
              <li
                key={installation.id}
                className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3 last:border-b-0"
              >
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <p className="text-sm font-medium break-words text-text">
                    {installation.accountLogin}
                  </p>
                  <p className="text-xs break-words text-text-subtle">
                    {installation.repositorySelection === "all"
                      ? "all repositories, push access checked per repository at ship time"
                      : `${installation.repositories.length} with push access: ${installation.repositories.slice(0, 4).join(", ")}${installation.repositories.length > 4 ? "…" : ""}`}
                  </p>
                  <p className="text-xs text-text-subtle">
                    {installation.githubLogin === null
                      ? "connected before the GitHub user was recorded; reconnect to open pull requests"
                      : `connected by @${installation.githubLogin}`}
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-danger-ghost btn-sm"
                  onClick={() => {
                    void run("github", async () => {
                      await send(`/api/settings/github/${installation.id}`, "DELETE");
                    });
                  }}
                >
                  Unlink
                </button>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section
        id="automation"
        title="Automation"
        lede="Defaults for runs in this workspace, including runs started over MCP. Pre-approved connector tools are chosen per tool above; every automatic approval is still written to the run log and the audit view."
      >
        <label className="flex items-start gap-3 text-sm text-text">
          <input
            type="checkbox"
            className={`mt-0.5 ${checkboxClass}`}
            checked={overview.automation.autoApprovePlans}
            disabled={busy === "automation"}
            onChange={(event) => {
              const autoApprovePlans = event.target.checked;
              void run("automation", async () => {
                await send("/api/settings/automation", "PUT", { autoApprovePlans });
              });
            }}
          />
          Approve mission plans automatically
        </label>
        <p className="text-sm break-words text-text-muted">
          {overview.automation.preapprovedTools.length === 0
            ? "No connector tools are pre-approved: every side effect asks first."
            : `Pre-approved: ${overview.automation.preapprovedTools.join(", ")}`}
        </p>
        {overview.automation.changedTools.length === 0 ? null : (
          <p className={`break-words ${callout.warning}`}>
            {`Changed since approved, asking again until re-approved: ${overview.automation.changedTools.join(", ")}`}
          </p>
        )}
        <ErrorLine message={errorFor("automation")} />
      </Section>
    </div>
  );
}
