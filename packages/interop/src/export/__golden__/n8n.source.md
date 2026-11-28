# n8n workflow: sources (read 2026-11-28)

- Node definitions from `n8n-nodes-base@2.49.8` (latest on npm, published 2026-11-27), `dist/node-definitions/nodes/n8n-nodes-base/*`:
  - `n8n-nodes-base.webhook` version 2.2: `httpMethod`, `path`, `responseMode` (`onReceived`).
  - `n8n-nodes-base.httpRequest` version 4.5: `method`, `url`, `authentication: "genericCredentialType"`, `genericAuthType: "httpHeaderAuth"` with credential `httpHeaderAuth`, `sendHeaders` / `headerParameters`, `sendBody`, `contentType: "json"`, `specifyBody: "json"`, `jsonBody`.
  - `n8n-nodes-base.wait` version 1.1: `resume: "webhook"`, `httpMethod`, `limitWaitTime`, `limitType: "afterTimeInterval"`, `resumeAmount`, `resumeUnit`.
- Wait node docs, https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.wait/: "On Webhook Call" resumes when `$execution.resumeUrl` is called; the URL is per execution.
- Workflow JSON: `{name, nodes, connections, settings, pinData}`; `connections.<source node name>.main[0][] = {node, type: "main", index}`.
- `webhookId` is left out: n8n assigns one when the workflow is imported or pasted (to confirm in the live check).
- The HTTP Request node calls Delegate's A2A endpoint with an inline push config whose URL is `$execution.resumeUrl`: REST v1 has no per-run callback, and Delegate's A2A push (ADR 0030 decision 12) POSTs `{task}` to that URL when the run reaches a final state.
