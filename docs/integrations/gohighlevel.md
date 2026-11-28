# GoHighLevel

Delegate works with GoHighLevel (HighLevel) in three ways. Pick the one that matches what you are building.

| You want | Use | Status |
|---|---|---|
| A HighLevel AI Agent that can call Delegate missions and saved agents as tools | AI Agent, Tools, MCP | Works today with an API token |
| A workflow step that sends a contact's message to a saved Delegate agent and waits for the reply | Marketplace custom workflow action | Off by default (`INTEROP.gohighlevel`) until its red-team area and a live check pass |
| A HighLevel workflow that starts when a Delegate run finishes | Delegate webhook to a HighLevel Inbound Webhook trigger | Works today |

Screenshots in this guide are marked *to capture on the live site*; they are added after the live check.

## 1. MCP in a HighLevel AI Agent

1. In Delegate, open **Settings, Connections** and create an API token. It starts with `dlg_`.
2. In HighLevel, open the AI Agent, then **Tools, MCP, Add server**. *(Screenshot: to capture on the live site.)*
3. Fill in:

| Field | Value |
|---|---|
| Transport | Streamable HTTP |
| URL | `https://delegate-beryl.vercel.app/api/mcp` |
| Authentication | Bearer |
| Token | `<DELEGATE_TOKEN>` (paste your `dlg_` token here, never into a shared file) |

4. Save. The agent sees `start_mission`, `start_autopilot`, `get_run`, `wait_for_run`, `list_runs`, `get_artifact`, `cancel_run` and one `agent_<slug>` tool per saved agent. Plans still wait for a person's approval in Delegate.

## 2. Custom workflow action with pause and resume

The action sends a contact's message to one saved Delegate agent and answers at once with the run id. When the run finishes, Delegate calls HighLevel's resume webhook with the reply, so the contact continues down the workflow.

### What Delegate expects

HighLevel signs nothing on custom actions; its docs only let the action send headers you configure. Delegate therefore authenticates the action with the saved agent's **webhook trigger token** (`dlgtr_…`), which can start runs of that one agent and nothing else, and which you can rotate at any time.

1. In Delegate, open the agent in the builder, add the **Webhook** trigger and copy its token. *(Screenshot: to capture on the live site.)*
2. In the HighLevel developer portal, create a private Marketplace app for your agency, then **Workflow Actions, Create**. *(Screenshot: to capture on the live site.)*
3. Under **Action Execution, API**, fill in:

| Field | Value |
|---|---|
| URL (POST) | `https://delegate-beryl.vercel.app/api/integrations/ghl/action` |
| Header `Authorization` | `Bearer <DELEGATE_TOKEN>` (the agent's `dlgtr_` token) |
| Header `Content-Type` | `application/json` |

4. Add the action fields. Their keys must be exactly these:

| Key | Type | Value |
|---|---|---|
| `agent` | Text, required | The agent's slug or id, for example `support-bot` |
| `message` | Text, required | The contact's message, for example `{{message.body}}` |
| `resumeUrl` | Hidden | The resume webhook URL HighLevel shows under **Pause Execution, Show API details** |

5. **Response Data** sample, to create custom variables:

```json
{ "status": "pending", "runId": "7d1d4f3e-2b8e-4c41-9e0f-3c2b1a0d9e8f", "runUrl": "https://delegate-beryl.vercel.app/runs/7d1d4f3e-2b8e-4c41-9e0f-3c2b1a0d9e8f" }
```

6. Turn on **Pause Execution**. When the run finishes, Delegate POSTs the action's `extras` object with these fields added:

```json
{
  "locationId": "…",
  "contactId": "…",
  "workflowId": "…",
  "status": "completed",
  "reply": "The agent's answer, at most 4,000 characters.",
  "runId": "…",
  "runUrl": "https://delegate-beryl.vercel.app/runs/…"
}
```

A failed run sends `"status": "failed"`, `"reply": null` and an `error` message.

### Limits and what is not yet confirmed

- **Not yet confirmed:** HighLevel does not publish the resume endpoint, its authentication or its hosts; they are shown inside the app under **Show API details**. Delegate only calls `https://services.leadconnectorhq.com` and `https://rest.gohighlevel.com`, on the default port, with no user name, password, query string or fragment, and sends no credential. If HighLevel needs one there, the resume call fails and is logged, the run itself still finishes, and the contact stays paused.
- A resume URL on any other host, or over `http`, is refused when the action arrives. The run still starts and its event log shows `integration.resume.refused` with the reason.
- Delegate tries the resume call three times within about 15 seconds of the run's end, through the same SSRF-guarded transport as webhooks. There is no longer-lived retry queue.
- Runs started by the action share the agent's webhook budget: 60 runs an hour per agent. Above that the action answers 429 with neutral copy and `Retry-After`.
- The contact id becomes the run's `contextId`, so runs for one contact are grouped.

## 3. Start a HighLevel workflow when a Delegate run finishes

1. In HighLevel, create a workflow with the **Inbound Webhook** trigger and copy its URL. *(Screenshot: to capture on the live site.)*
2. In Delegate, open **Settings, Webhooks**, add an endpoint with that URL and choose `run.completed` (and `run.failed` if you want failures too).
3. Each delivery is JSON with the run's id, mission, status, summary and `url`, signed with `Delegate-Signature` (and Standard Webhooks headers once they are switched on). HighLevel's Inbound Webhook does not verify signatures; map the fields you need in the trigger.

## Copy-paste values

| What | Value |
|---|---|
| MCP URL | `https://delegate-beryl.vercel.app/api/mcp` |
| Action URL | `https://delegate-beryl.vercel.app/api/integrations/ghl/action` |
| Token placeholder | `<DELEGATE_TOKEN>` |
| Resume hosts Delegate calls | `services.leadconnectorhq.com`, `rest.gohighlevel.com` |
