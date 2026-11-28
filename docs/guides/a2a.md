# Call Delegate from A2A agents

Agent builders that speak [A2A](https://a2a-protocol.org/latest/specification/) (Google ADK, LangGraph, CrewAI, Copilot Studio, Azure AI Foundry) can hand Delegate a task over JSON-RPC. Every runnable mission and every saved agent is an A2A agent. This surface is off on this deployment until the merged tree passes the full check, red-team and security review and a live check with an A2A sample client (its red-team cases are `ix-005`, `ix-006` and `ix-009` in the `interop` area); `INTEROP.a2a` switches it on, and a deployment that does serves what follows.

## Discover

- Platform card: `GET /.well-known/agent-card.json`, public. One skill per mission (Company X-ray, AI Automation Audit, Build-an-Agent, Custom goal, Repo X-ray, Autopilot); each skill's description names its own endpoint, `/a2a/missions/<missionId>`. The card's own endpoint is Autopilot, which picks the missions itself.
- Saved agent card: `GET /a2a/<agentId>/.well-known/agent-card.json`, with the workspace's token, because an agent belongs to one workspace. Its endpoint is `/a2a/<agentId>`.

## Authenticate

Send `Authorization: Bearer <token>`: a workspace API token (`dlg_…`, Settings → Connections), or an OAuth access token issued for the resource `https://<your-host>/a2a`. A token issued for `/api/mcp` is refused here.

## Send a message

```bash
curl -s -X POST "$DELEGATE_URL/a2a/missions/company-xray" \
  -H "Authorization: Bearer $DELEGATE_TOKEN" \
  -H "Content-Type: application/json" \
  -H "A2A-Version: 1.0" \
  -d '{"jsonrpc":"2.0","id":1,"method":"SendMessage","params":{"message":{"messageId":"m1","role":"ROLE_USER","parts":[{"text":"Map https://acme.example"}]}}}'
```

- The task id is the run id; `contextId` is the one you sent to a saved agent, or the run id for a mission.
- A mission reads its input from the message: the first `https://` link becomes `url`, the text becomes `goal`, and a `data` part such as `{"url": "…", "focus": "…"}` sets fields directly. A message the mission cannot use answers `-32602` with what is missing.
- `SendMessage` waits up to 25 seconds for the task to finish or to need a decision, then answers with its state; send `configuration.returnImmediately: true` to get it at once. `SendStreamingMessage` streams the task, its status changes, the deliverable as an `artifactUpdate` and the final status, for up to 50 seconds; `SubscribeToTask` picks it up again.
- States: `TASK_STATE_WORKING`, `TASK_STATE_INPUT_REQUIRED` (a plan or a side effect waits for a person on the run page), `TASK_STATE_COMPLETED`, `TASK_STATE_FAILED`, `TASK_STATE_CANCELED`. Each message starts a new task; decisions are made on the run page, not over A2A.
- Also served: `GetTask`, `ListTasks`, `CancelTask`, and the four push-config methods. `GetExtendedAgentCard` answers `-32007`: the public card is complete.

## Version 0.3 clients

The 0.3 method names (`message/send`, `message/stream`, `tasks/get`, `tasks/cancel`, `tasks/resubscribe`, `tasks/pushNotificationConfig/*`) are accepted. A request with a 0.3 name and no `A2A-Version` header, or with `A2A-Version: 0.3`, is answered in 0.3 shapes (`kind` fields, lower-case states, `final` on the last status update). Any other version answers `-32009` with the supported list.

## Push notifications

`CreateTaskPushNotificationConfig` (or `configuration.taskPushNotificationConfig` on `SendMessage`) registers an `https` URL on a public host; private, loopback, link-local and metadata addresses are refused, as for webhooks. When the task finishes, Delegate POSTs `{"task": …}` as `application/a2a+json` with `X-A2A-Notification-Token`, and signs it like a webhook: `Delegate-Signature` and `webhook-signature`, both keyed with your token (Delegate makes one and returns it when you send none). It tries three times within about 15 seconds. The URL and the token are stored encrypted, need `DELEGATE_ENCRYPTION_KEY`, and are erased with the run.
