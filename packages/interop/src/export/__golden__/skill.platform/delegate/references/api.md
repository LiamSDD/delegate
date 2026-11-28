# Delegate API reference

Base URL: `https://delegate.example/api/v1`. Every request sends `Authorization: Bearer <DELEGATE_TOKEN>`. The OpenAPI document is at `https://delegate.example/api/v1/openapi.json`.

## Missions

| Id | Mission | Needs | Also takes | What it does |
|---|---|---|---|---|
| `company-xray` | Company X-ray | `url` | none | Maps a company from its public site. |
| `autopilot` | Autopilot | `goal` | `url` | Carries a goal through the missions it needs. |

Start one with `POST /runs` and `{"missionId": "<id>", "input": {...}}`.

## Endpoints

| Method | Path | What |
|---|---|---|
| POST | `/runs` | Start a mission. |
| GET | `/runs` | The workspace's runs, newest first. |
| GET | `/runs/{runId}` | Status, plan, steps, approvals and, once finished, the deliverable. |
| GET | `/runs/{runId}/events` | The run's events as Server-Sent Events. |
| POST | `/runs/{runId}/cancel` | Stop a run. |
| POST | `/runs/{runId}/plan/approve` | Approve the plan, only on the user's explicit instruction. |
| POST | `/runs/{runId}/plan/reject` | Reject the plan with a reason. |
| GET | `/runs/{runId}/artifacts/{artifactId}` | One artifact's content. |
| POST | `/agents/{agentId}/runs` | Send a saved agent a message: `{message, contextId?}`. |

## Errors

Errors are JSON `{error: {code, message}}`. 401 means the token is missing or revoked; 429 means wait for the `Retry-After` seconds before trying again.

## MCP

The same missions, runs and saved agents are MCP tools at `https://delegate.example/api/mcp` (Streamable HTTP, `Authorization: Bearer <DELEGATE_TOKEN>`).
