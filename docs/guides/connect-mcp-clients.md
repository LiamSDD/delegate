# Connect Claude Code, Codex, Cursor and VS Code

Delegate is a remote MCP server at `/api/mcp`. Add it to your coding agent once, then ask the agent to "run a company X-ray on acme.com with Delegate". The run streams live in the web app, under the same policies, approvals, quotas and audit log as a run you start in the browser.

## 1. Create a token

Open https://trydelegate.app/settings/connections and choose **Create token**. Give it a name you will recognise later, such as "Claude Code on my laptop".

- The token is `dlg_` followed by 32 random bytes. It is shown once. Delegate stores a SHA-256 hash and a 12-character lookup prefix, so it cannot show the token again.
- A token acts for one workspace, with the rights of the member who created it.
- A workspace can have at most 10 active tokens. **Revoke** asks once, then is immediate and permanent, because every request resolves the token in the database.
- Every token expires: choose 7, 30 or 90 days (90 by default). An expired token is refused and leaves the list; create a new one.
- **Full access** tokens start and read runs and decide on plans. **Read-only** tokens list and read runs, their events and artifacts (REST `GET` requests, and the MCP `get_run`, `list_runs` and `get_artifact` tools); anything that would start, decide, cancel or change something is refused. No token can change settings: tokens, connectors, GitHub and automation defaults need the browser session.

## 2. Add Delegate to your client

The snippets below are the ones the Connections page shows for the live site. On your own deployment the page shows them with your address. After you create a token, the page fills the token into the snippets that take it directly.

### Claude Code

Run in a terminal, then check the connection with `/mcp` inside Claude Code.

```bash
claude mcp add --transport http delegate https://trydelegate.app/api/mcp \
  --header "Authorization: Bearer <your-delegate-token>"
```

### Codex

Add to `~/.codex/config.toml`, then export `DELEGATE_TOKEN` in the shell that starts Codex.

```toml
[mcp_servers.delegate]
url = "https://trydelegate.app/api/mcp"
bearer_token_env_var = "DELEGATE_TOKEN"

# export DELEGATE_TOKEN=<your-delegate-token>
```

### Cursor

Add to `~/.cursor/mcp.json`, or to `.cursor/mcp.json` in a project. The token is read from the `DELEGATE_TOKEN` environment variable.

```json
{
  "mcpServers": {
    "delegate": {
      "url": "https://trydelegate.app/api/mcp",
      "headers": {
        "Authorization": "Bearer ${env:DELEGATE_TOKEN}"
      }
    }
  }
}
```

### VS Code

Add to `.vscode/mcp.json`. VS Code prompts for the token once and stores it securely.

```json
{
  "inputs": [
    {
      "type": "promptString",
      "id": "delegate-token",
      "description": "Delegate API token",
      "password": true
    }
  ],
  "servers": {
    "delegate": {
      "type": "http",
      "url": "https://trydelegate.app/api/mcp",
      "headers": {
        "Authorization": "Bearer ${input:delegate-token}"
      }
    }
  }
}
```

### Any other MCP client

The endpoint speaks Streamable HTTP, stateless, with JSON responses. Send the token on every request.

```text
URL:        https://trydelegate.app/api/mcp
Transport:  Streamable HTTP (POST only, no session)
Header:     Authorization: Bearer <your-delegate-token>
```

### Clients that only speak stdio

A thin local server in this repository talks to the REST API with the same token.

```bash
DELEGATE_URL=https://trydelegate.app DELEGATE_TOKEN=<your-delegate-token> \
  pnpm --filter @delegate/mcp-server stdio
```

The stdio server offers the same tools. Its `start_mission` starts `company-xray`, `automation-audit` and `build-agent` only. Use the HTTP endpoint for the other missions.

## 3. Use it

| Tool              | What it does                                                                                                                                                                                                                  |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `start_mission`   | Starts `company-xray`, `automation-audit`, `build-agent`, `custom-goal` or `repo-xray`. Returns the run id and the web URL where the run streams live.                                                                        |
| `start_autopilot` | Starts an Autopilot run from a goal and an optional company URL.                                                                                                                                                              |
| `get_run`         | Status, step summary and, when finished, the deliverable. For an Autopilot run it lists the children with their status.                                                                                                       |
| `wait_for_run`    | Long-polls until the run finishes, needs a plan decision, or the timeout passes: 25 seconds by default, 120 at most. Call it again while the run is still working.                                                            |
| `approve_plan`    | Approves the plan a run is waiting on.                                                                                                                                                                                        |
| `reject_plan`     | Rejects it, with an optional reason. The run stops.                                                                                                                                                                           |
| `list_runs`       | The most recent runs in the workspace, 50 at most.                                                                                                                                                                            |
| `get_artifact`    | Reads one artifact of a run: a deliverable, a source snapshot or a connector output.                                                                                                                                          |
| `cancel_run`      | Cancels a run that has not finished. A run that already finished stays as it is.                                                                                                                                              |
| `agent_<slug>`    | One tool per saved agent of the token's workspace, with `message` and an optional `contextId`. It starts a run of the agent's saved definition; its deliverable is the reply. Listed only where saved agents are switched on. |

Finished deliverables are also MCP resources at `delegate://runs/{runId}/deliverable`.

A typical exchange is `start_mission`, then `wait_for_run` in a loop. If the workspace does not approve plans automatically, `wait_for_run` returns as soon as the plan needs a decision, and your agent calls `approve_plan` or `reject_plan`. Ship-a-PR is not a tool here: a pull request is approved on the run page, where the diff is.

## Protocol revisions

Clients that send `initialize` (revisions 2025-03-26 to 2025-11-25) get the SDK transport described above. Where the 2026-07-28 revision is switched on, a request that carries `MCP-Protocol-Version: 2026-07-28` and the per-request `_meta` is answered statelessly by hand-written code: `server/discover`, `tools/list`, `tools/call` and `ping`. Both revisions list the same tools. A mismatch between the `MCP-Protocol-Version`, `Mcp-Method` or `Mcp-Name` header and the body answers 400 with `HeaderMismatch` (`-32020`).

Where MCP Tasks are switched on too, a client that declares the `io.modelcontextprotocol/tasks` extension gets a task back from `start_mission`, `start_autopilot` and the agent tools. The task id is the run id. `tasks/get` maps the run's state to `working`, `input_required` (a plan or an approval is waiting), `completed`, `failed` or `cancelled`; `tasks/update` accepts a plan decision; `tasks/cancel` cancels the run.

Both are switched on, with their red-team cases in the `interop` area (`ix-014` for the header rule).

## Signing in with OAuth instead of a token

ChatGPT, Claude.ai, OpenClaw and Hermes connect through OAuth 2.1 rather than a pasted header. OAuth is off on this deployment until the merged tree passes the full check, red-team and security review and a live MCP Inspector check (its red-team cases are `ix-007` to `ix-010` in the `interop` area; `INTEROP.mcpOAuth` switches it on). Where it is on, Delegate is the authorization server for its own MCP endpoint:

- A request without a token gets `401` with `WWW-Authenticate: Bearer realm="delegate", resource_metadata="https://<your-host>/.well-known/oauth-protected-resource", scope="missions:run agents:run"`. The Protected Resource Metadata names `https://<your-host>/api/mcp` as the resource and the same host as the authorization server; its metadata is at `/.well-known/oauth-authorization-server`.
- Clients identify themselves with a Client ID Metadata Document (an https URL as `client_id`, fetched with SSRF checks, at most 16 KB, 5 seconds, no redirects). Dynamic Client Registration at `/api/oauth/register` remains for older clients. Only public clients with PKCE `S256` are accepted; `plain` is refused.
- The consent page at `/oauth/authorize` shows the app, the exact redirect URI it returns to, what it may do and which endpoint (MCP or A2A) the access reaches. An app with a metadata document is named by the document and its host; an app registered through `/api/oauth/register` is named by its redirect URI's host, with a warning that it registered automatically and Delegate has not verified it, because anyone can register any name. The redirect URI must match the client's list character for character. The answer carries `iss` (RFC 9207).
- Codes are single use and expire after 10 minutes; using one twice also revokes the access it bought. An access token lasts one hour, is bound to the `resource` it was issued for (RFC 8707), is refused by every other endpoint (REST v1 included), and there is no refresh token: the client asks again.
- Scopes: `missions:run` starts missions and Autopilot runs, decides their plans, and reads and cancels every run in the workspace; `agents:run` talks to saved agents and reads and cancels only those agents' runs (`get_run`, `list_runs`, `get_artifact` and `cancel_run` treat every other run as not visible, and so do A2A `GetTask`, `CancelTask`, `ListTasks` and push configs on mission endpoints). Live OAuth access is listed under **Settings → Connections**, where it can be revoked like a token.

Static `dlg_` tokens keep working everywhere for clients that only send a header (n8n, GoHighLevel, Copilot Studio, the CLI).

## Limits

- The transport is stateless. Every POST builds a fresh server object and handles one batch of messages, so there are no sessions, no server-sent notifications and no resumable streams. GET and DELETE answer 405. `wait_for_run` is the progress mechanism.
- Each token may make 1,200 MCP requests an hour. Starting a run also counts against the same run limits as the browser: 5 an hour per workspace and 20 an hour per network address on the hosted site. These counters live in memory on each server instance.
- A tool result carries at most 60,000 characters of deliverable. Longer ones are cut with a pointer to `get_artifact` and the resource.

## What the token does not bypass

Every MCP request runs through the same tenant isolation as a cookie session: the token resolves to a workspace and a user, and row-level security applies from there. Plans still need approval unless the workspace approves them automatically, and side effects still ask a person. The design and its threat model are in ADR 0014.
