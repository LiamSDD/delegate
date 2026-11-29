"use client";

import { type ReactNode, useState, type SyntheticEvent } from "react";

import { errorText, NoContent, sendJson as send } from "@/lib/client-request";
import { clientSnippets, type ClientSnippet } from "@/lib/connection-snippets";
import {
  ConnectionsOverviewSchema,
  type ConnectionsOverviewView,
  CreatedTokenSchema,
} from "@/lib/connections-schema";
import { GITHUB_CONNECT_PATH } from "@/server/github-app-status";

import { ConfirmStrip } from "./confirm-strip";
import {
  callout,
  checkboxClass,
  fieldGrid,
  fieldStack,
  innerList,
  SettingsBody,
  SettingsEmpty,
  SettingsFooter,
  settingsList,
  SettingsSection as Section,
} from "./section";

type Connector = ConnectionsOverviewView["connectors"][number];
type Token = ConnectionsOverviewView["tokens"][number];

const dateFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" });

export const TOKEN_LIFETIMES = [
  { days: 7, label: "7 days" },
  { days: 30, label: "30 days" },
  { days: 90, label: "90 days" },
] as const;

export const REFRESH_FAILED =
  "The change was saved, but this page could not be refreshed. Reload to see it.";

export function revokeTokenWarning(token: Pick<Token, "name">): string {
  return `Revoke ${token.name}? Every client using it, such as Claude Code or Codex, stops working at once. This cannot be undone.`;
}

export function removeConnectorWarning(connector: Pick<Connector, "name">): string {
  return `Remove ${connector.name}? Its tools disappear from runs, and pre-approvals for them are dropped. You can add the server again later.`;
}

function reload(): Promise<ConnectionsOverviewView> {
  return send("/api/settings/connections", "GET", ConnectionsOverviewSchema);
}

function ErrorLine({ message }: { message: string | null }) {
  return message === null ? null : (
    <p role="alert" className={`animate-fade-in ${callout.danger}`}>
      {message}
    </p>
  );
}

function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  return (
    <button
      type="button"
      className="btn btn-secondary btn-sm"
      aria-live="polite"
      onClick={() => {
        navigator.clipboard.writeText(text).then(
          () => {
            setState("copied");
            setTimeout(() => {
              setState("idle");
            }, 1500);
          },
          () => {
            setState("failed");
          },
        );
      }}
    >
      {state === "copied"
        ? "Copied"
        : state === "failed"
          ? "Copy blocked: select the text and copy it"
          : label}
    </button>
  );
}

function Snippets({ snippets }: { snippets: ClientSnippet[] }) {
  const [active, setActive] = useState<ClientSnippet["id"]>("claude-code");
  const current = snippets.find((snippet) => snippet.id === active) ?? snippets[0];
  if (current === undefined) return null;
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div role="tablist" aria-label="MCP client" className="tablist w-fit">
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
      <div key={current.id} role="tabpanel" className="flex min-w-0 animate-fade-in flex-col gap-2">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <p className="min-w-0 text-sm break-words text-text-muted">{current.where}</p>
          <CopyButton text={current.code} />
        </div>
        <pre className="code-block overflow-x-auto">{current.code}</pre>
        <p className="field-hint break-words">Format checked against {current.verifiedAgainst}</p>
      </div>
    </div>
  );
}

export function tokenLifetimeText(token: Pick<Token, "expiresAt" | "revokedAt">): string {
  if (token.revokedAt !== null) return `revoked ${dateFormat.format(new Date(token.revokedAt))}`;
  return token.expiresAt === null
    ? "no expiry"
    : `expires ${dateFormat.format(new Date(token.expiresAt))}`;
}

function TokenRow({
  token,
  busy,
  onRevoke,
}: {
  token: Token;
  busy: boolean;
  onRevoke: (id: string) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  return (
    <li className="flex min-w-0 flex-col gap-3 px-4 py-3 @lg:px-5">
      <div className="flex min-w-0 flex-col gap-2 @md:flex-row @md:items-center @md:justify-between @md:gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <p className="min-w-0 text-sm font-medium break-words text-text">{token.name}</p>
            <code className="rounded-xs bg-surface-2 px-1.5 py-0.5 font-mono text-2xs text-text-muted">
              {token.prefix}…
            </code>
            {token.revokedAt === null ? (
              <span className="badge badge-success">active</span>
            ) : (
              <span className="badge badge-danger">revoked</span>
            )}
            <span className="badge">{token.access === "read" ? "read-only" : "full access"}</span>
          </div>
          <p className="text-xs text-text-subtle tabular">
            created {dateFormat.format(new Date(token.createdAt))} · {tokenLifetimeText(token)} ·{" "}
            {token.lastUsedAt === null
              ? "never used"
              : `last used ${dateFormat.format(new Date(token.lastUsedAt))}`}
          </p>
        </div>
        {token.revokedAt === null ? (
          <button
            type="button"
            className="btn btn-danger-ghost btn-sm self-start @md:self-auto"
            aria-expanded={confirming}
            disabled={busy}
            onClick={() => {
              setConfirming(true);
            }}
          >
            Revoke
          </button>
        ) : null}
      </div>
      {confirming && token.revokedAt === null ? (
        <ConfirmStrip
          message={revokeTokenWarning(token)}
          confirmLabel="Revoke token"
          busy={busy}
          onCancel={() => {
            setConfirming(false);
          }}
          onConfirm={() => {
            onRevoke(token.id);
          }}
        />
      ) : null}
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
  const [confirming, setConfirming] = useState(false);
  return (
    <li className="flex min-w-0 flex-col gap-3 px-4 py-4 @lg:px-5">
      <div className="flex min-w-0 flex-col gap-3 @lg:flex-row @lg:items-start @lg:justify-between">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <p className="min-w-0 font-mono text-sm font-medium break-all text-text">
              {connector.name}
            </p>
            <span className="badge tabular">
              {connector.tools.length} {connector.tools.length === 1 ? "tool" : "tools"}
            </span>
          </div>
          <p className="truncate text-xs text-text-subtle">
            <span className="font-mono">{connector.url}</span> ·{" "}
            {connector.hasSecret
              ? `${connector.authHeaderName ?? "secret"} (encrypted)`
              : "no secret"}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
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
            aria-expanded={confirming}
            onClick={() => {
              setConfirming(true);
            }}
            disabled={busy}
          >
            Remove
          </button>
        </div>
      </div>
      {confirming ? (
        <ConfirmStrip
          message={removeConnectorWarning(connector)}
          confirmLabel="Remove server"
          busy={busy}
          onCancel={() => {
            setConfirming(false);
          }}
          onConfirm={onDelete}
        />
      ) : null}
      <ul className={innerList}>
        {connector.tools.map((tool) => {
          const fullName = `mcp__${connector.name}__${tool.name.replace(/[^A-Za-z0-9_-]/g, "_")}`;
          return (
            <li
              key={tool.name}
              className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2.5 text-sm"
            >
              <code className="min-w-0 font-mono text-xs break-all text-text">{tool.name}</code>
              {tool.withheld ? (
                <span className="badge badge-danger">
                  withheld: description addresses the model
                </span>
              ) : tool.readOnly ? (
                <span className="badge badge-success">read-only · runs under policy</span>
              ) : (
                <label className="flex min-w-0 cursor-pointer flex-wrap items-center gap-2 text-text-muted">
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
                <span className="w-full min-w-0 text-xs break-words text-text-subtle">
                  {tool.description}
                </span>
              )}
            </li>
          );
        })}
        {connector.tools.length === 0 ? (
          <li className="px-3 py-2.5 text-sm text-text-subtle">This server lists no tools.</li>
        ) : null}
      </ul>
    </li>
  );
}

export function ConnectionsPanel({
  initial,
  origin,
  githubSetup = null,
}: {
  initial: ConnectionsOverviewView;
  origin: string;
  githubSetup?: ReactNode;
}) {
  const [overview, setOverview] = useState(initial);
  const [freshToken, setFreshToken] = useState<string | null>(null);
  const [tokenName, setTokenName] = useState("");
  const [tokenDays, setTokenDays] = useState<(typeof TOKEN_LIFETIMES)[number]["days"]>(90);
  const [tokenAccess, setTokenAccess] = useState<Token["access"]>("full");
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
    } catch (failure) {
      setError({ section, message: errorText(failure, "That did not work. Try again.") });
      setBusy(null);
      return;
    }
    try {
      setOverview(await reload());
    } catch {
      setError({ section, message: REFRESH_FAILED });
    }
    setBusy(null);
  };

  const errorFor = (section: string) => (error?.section === section ? error.message : null);

  const createToken = (event: SyntheticEvent) => {
    event.preventDefault();
    void run("tokens", async () => {
      const created = await send("/api/settings/tokens", "POST", CreatedTokenSchema, {
        name: tokenName.trim() || "MCP client",
        lifetimeDays: tokenDays,
        access: tokenAccess,
      });
      setFreshToken(created.token);
      setTokenName("");
    });
  };

  const addConnector = (event: SyntheticEvent) => {
    event.preventDefault();
    const { name, url, authType, headerName, secret } = connectorForm;
    void run("connectors", async () => {
      await send("/api/settings/connectors", "POST", NoContent, {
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
      await send("/api/settings/automation", "PUT", NoContent, { preapprovedTools: next });
    });
  };

  return (
    <>
      <Section
        id="mcp-server"
        title="Use Delegate from Claude Code, Codex or any MCP client"
        lede="Create an API token for this workspace, then add Delegate as a remote MCP server. Runs started from your terminal appear live here. Tokens are shown once, stored only as a SHA-256 hash, expire after the period you choose, and can be revoked at any time."
      >
        <SettingsBody>
          <Snippets snippets={clientSnippets(origin, freshToken ?? undefined)} />
        </SettingsBody>
        {overview.tokens.length === 0 ? null : (
          <ul className={`stagger ${settingsList}`} aria-label="API tokens">
            {overview.tokens.map((token) => (
              <TokenRow
                key={token.id}
                token={token}
                busy={busy === "tokens"}
                onRevoke={(id) => {
                  void run("tokens", async () => {
                    await send(`/api/settings/tokens/${id}`, "DELETE", NoContent);
                  });
                }}
              />
            ))}
          </ul>
        )}
        <form onSubmit={createToken} className="contents">
          <SettingsBody divided>
            <div className={fieldGrid}>
              <label className={fieldStack}>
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
              <label className={fieldStack}>
                <span className="field-label">Expires after</span>
                <select
                  className="field"
                  value={tokenDays}
                  onChange={(event) => {
                    const chosen = TOKEN_LIFETIMES.find(
                      (option) => String(option.days) === event.target.value,
                    );
                    if (chosen !== undefined) setTokenDays(chosen.days);
                  }}
                >
                  {TOKEN_LIFETIMES.map((option) => (
                    <option key={option.days} value={option.days}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <div className={`${fieldStack} @md:col-span-2`}>
                <span id="token-access-label" className="field-label">
                  Access
                </span>
                <div
                  role="radiogroup"
                  aria-labelledby="token-access-label"
                  className="segmented w-fit"
                >
                  {(
                    [
                      { value: "full", label: "Full access" },
                      { value: "read", label: "Read-only" },
                    ] as const
                  ).map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      role="radio"
                      aria-checked={tokenAccess === option.value}
                      onClick={() => {
                        setTokenAccess(option.value);
                      }}
                      className={
                        tokenAccess === option.value
                          ? "inline-flex h-7 items-center rounded-md bg-surface px-3 text-xs font-medium text-text shadow-xs ring-1 ring-border transition-colors"
                          : "inline-flex h-7 items-center rounded-md px-3 text-xs font-medium text-text-muted transition-colors hover:text-text"
                      }
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
                <span className="field-hint text-pretty">
                  {tokenAccess === "read"
                    ? "Lists and reads runs, their events and artifacts over the REST API and MCP. It cannot start, approve, cancel or change anything."
                    : "Starts and approves runs and uses this workspace's saved model keys, like the web app."}
                </span>
              </div>
            </div>
            <ErrorLine message={errorFor("tokens")} />
            {freshToken === null ? null : (
              <div className="flex min-w-0 animate-fade-in flex-col gap-3 rounded-lg border border-accent/30 bg-accent-soft p-4">
                <p className="text-sm font-medium text-text">
                  Copy this token now. Delegate does not store it and cannot show it again.
                </p>
                <div className="flex min-w-0 flex-wrap items-center gap-3">
                  <code className="min-w-0 flex-1 overflow-x-auto rounded-md border border-border bg-surface px-3 py-2 font-mono text-xs break-all text-text">
                    {freshToken}
                  </code>
                  <CopyButton text={freshToken} label="Copy token" />
                </div>
              </div>
            )}
          </SettingsBody>
          <SettingsFooter>
            <button type="submit" className="btn btn-primary" disabled={busy === "tokens"}>
              Create token
            </button>
          </SettingsFooter>
        </form>
      </Section>

      <Section
        id="connectors"
        title="Your MCP servers"
        lede="Add remote MCP servers (Streamable HTTP). Delegate lists their tools on connect. Read-only tools run under your policies; every other tool asks for approval unless you pre-approve it here. Tool output is read by the quarantined reader, never passed raw to an agent."
      >
        <form onSubmit={addConnector} className="contents">
          <SettingsBody>
            {overview.encryptionConfigured ? null : (
              <p className={callout.warning}>
                DELEGATE_ENCRYPTION_KEY is not set on this deployment, so connectors that need a
                secret cannot be added. Servers without credentials still work.
              </p>
            )}
            <div className={fieldGrid}>
              <label className={fieldStack}>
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
              <label className={fieldStack}>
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
              <label className={fieldStack}>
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
              {connectorForm.authType === "none" ? null : (
                <div className="flex min-w-0 animate-fade-in flex-col gap-4 @md:col-span-2 @lg:flex-row">
                  {connectorForm.authType === "header" ? (
                    <label className={`${fieldStack} @lg:w-44 @lg:shrink-0`}>
                      <span className="field-label">Header</span>
                      <input
                        className="field font-mono"
                        required
                        placeholder="X-Api-Key"
                        value={connectorForm.headerName}
                        onChange={(event) => {
                          setConnectorForm({ ...connectorForm, headerName: event.target.value });
                        }}
                      />
                    </label>
                  ) : null}
                  <label className={`${fieldStack} flex-1`}>
                    <span className="field-label">Secret (encrypted at rest)</span>
                    <input
                      className="field font-mono"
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
            </div>
          </SettingsBody>
          <SettingsFooter>
            <button type="submit" className="btn btn-primary" disabled={busy === "connectors"}>
              {busy === "connectors" ? "Connecting…" : "Connect and list tools"}
            </button>
          </SettingsFooter>
        </form>
      </Section>

      <ErrorLine message={errorFor("connectors")} />

      <Section
        id="connector-list"
        title="Connected servers"
        actions={<span className="badge tabular">{overview.connectors.length} connected</span>}
      >
        {overview.connectors.length === 0 ? (
          <SettingsBody>
            <SettingsEmpty>
              No MCP server is connected yet: add one above to list its tools.
            </SettingsEmpty>
          </SettingsBody>
        ) : (
          <ul className={`stagger ${settingsList}`} aria-label="Connected MCP servers">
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
                    await send(`/api/settings/connectors/${connector.id}`, "POST", NoContent);
                  });
                }}
                onDelete={() => {
                  void run("connectors", async () => {
                    await send(`/api/settings/connectors/${connector.id}`, "DELETE", NoContent);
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
        {overview.github.configured ? null : (
          <SettingsBody>
            <p className="max-w-2xl text-sm break-words text-text-muted text-pretty">
              GitHub is not set up on this deployment. Changes are handed over as downloadable
              patches instead of pull requests.
            </p>
            {githubSetup}
          </SettingsBody>
        )}
        {errorFor("github") === null ? null : (
          <SettingsBody>
            <ErrorLine message={errorFor("github")} />
          </SettingsBody>
        )}
        {overview.github.installations.length === 0 ? null : (
          <ul className={`stagger ${settingsList}`} aria-label="GitHub installations">
            {overview.github.installations.map((installation) => (
              <li
                key={installation.id}
                className="flex min-w-0 flex-col gap-2 px-4 py-3 @md:flex-row @md:items-center @md:justify-between @md:gap-4 @lg:px-5"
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
                  <p className="text-xs break-words text-text-subtle">
                    {installation.githubLogin === null
                      ? "connected before the GitHub user was recorded; reconnect to open pull requests"
                      : `connected by @${installation.githubLogin}`}
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-danger-ghost btn-sm self-start @md:self-auto"
                  onClick={() => {
                    void run("github", async () => {
                      await send(`/api/settings/github/${installation.id}`, "DELETE", NoContent);
                    });
                  }}
                >
                  Unlink
                </button>
              </li>
            ))}
          </ul>
        )}
        {overview.github.configured ? (
          <SettingsFooter>
            {overview.github.installUrl === null ? null : (
              <a href={overview.github.installUrl} className="btn btn-secondary">
                Install on repositories
              </a>
            )}
            <a href={GITHUB_CONNECT_PATH} className="btn btn-primary">
              Connect GitHub
            </a>
          </SettingsFooter>
        ) : null}
      </Section>

      <Section
        id="automation"
        title="Automation"
        lede="Defaults for runs in this workspace, including runs started over MCP. Pre-approved connector tools are chosen per tool above; every automatic approval is still written to the run log and the audit view."
      >
        <SettingsBody>
          <label className="flex cursor-pointer items-start gap-3 text-sm text-text">
            <input
              type="checkbox"
              className={`mt-0.5 ${checkboxClass}`}
              checked={overview.automation.autoApprovePlans}
              disabled={busy === "automation"}
              onChange={(event) => {
                const autoApprovePlans = event.target.checked;
                void run("automation", async () => {
                  await send("/api/settings/automation", "PUT", NoContent, { autoApprovePlans });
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
        </SettingsBody>
      </Section>
    </>
  );
}
