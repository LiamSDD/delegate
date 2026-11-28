import {
  displayName,
  entryMission,
  type ExportContext,
  exportOrigin,
  oneLine,
  scrubValue,
  skillName,
} from "./context";

export const N8N_NODE_TYPES = {
  webhook: { type: "n8n-nodes-base.webhook", typeVersion: 2.2 },
  httpRequest: { type: "n8n-nodes-base.httpRequest", typeVersion: 4.5 },
  wait: { type: "n8n-nodes-base.wait", typeVersion: 1.1 },
} as const;

export const N8N_MCP_CLIENT_NODE = {
  type: "@n8n/n8n-nodes-langchain.mcpClientTool",
  typeVersion: 1.4,
} as const;

export const N8N_CREDENTIAL_NAME = "Delegate";

const NODE_NAMES = {
  webhook: "Webhook",
  httpRequest: "Send to Delegate",
  wait: "Wait for the reply",
} as const;

function a2aEndpoint(ctx: ExportContext): string {
  const origin = exportOrigin(ctx);
  if (ctx.agent !== undefined) return `${origin}/a2a/${encodeURIComponent(ctx.agent.slug)}`;
  return `${origin}/a2a/missions/${encodeURIComponent(entryMission(ctx).id)}`;
}

const SEND_MESSAGE_BODY =
  "={{ JSON.stringify({ jsonrpc: '2.0', id: $execution.id, method: 'SendMessage', params: { message: { messageId: $execution.id, role: 'ROLE_USER', parts: [{ text: String($json.body.message) }] }, configuration: { returnImmediately: true, taskPushNotificationConfig: { url: $execution.resumeUrl } } } }) }}";

export function exportN8nWorkflow(ctx: ExportContext): Record<string, unknown> {
  return scrubValue({
    name: `Delegate: ${oneLine(displayName(ctx))}`,
    nodes: [
      {
        parameters: {
          httpMethod: "POST",
          path: `delegate-${skillName(ctx)}`,
          responseMode: "onReceived",
          options: {},
        },
        name: NODE_NAMES.webhook,
        type: N8N_NODE_TYPES.webhook.type,
        typeVersion: N8N_NODE_TYPES.webhook.typeVersion,
        position: [0, 0],
        notes: 'POST {"message": "..."} to this webhook to start a Delegate run.',
      },
      {
        parameters: {
          method: "POST",
          url: a2aEndpoint(ctx),
          authentication: "genericCredentialType",
          genericAuthType: "httpHeaderAuth",
          sendHeaders: true,
          headerParameters: { parameters: [{ name: "A2A-Version", value: "1.0" }] },
          sendBody: true,
          contentType: "json",
          specifyBody: "json",
          jsonBody: SEND_MESSAGE_BODY,
          options: {},
        },
        name: NODE_NAMES.httpRequest,
        type: N8N_NODE_TYPES.httpRequest.type,
        typeVersion: N8N_NODE_TYPES.httpRequest.typeVersion,
        position: [220, 0],
        credentials: { httpHeaderAuth: { name: N8N_CREDENTIAL_NAME } },
        notes: `Header Auth credential named ${N8N_CREDENTIAL_NAME}: name Authorization, value Bearer ${ctx.tokenPlaceholder}.`,
      },
      {
        parameters: {
          resume: "webhook",
          httpMethod: "POST",
          limitWaitTime: true,
          limitType: "afterTimeInterval",
          resumeAmount: 1,
          resumeUnit: "days",
          options: {},
        },
        name: NODE_NAMES.wait,
        type: N8N_NODE_TYPES.wait.type,
        typeVersion: N8N_NODE_TYPES.wait.typeVersion,
        position: [440, 0],
        notes:
          "Delegate calls this node's resume URL with {task} when the run finishes. The reply is in body.task.status.message.",
      },
    ],
    connections: {
      [NODE_NAMES.webhook]: {
        main: [[{ node: NODE_NAMES.httpRequest, type: "main", index: 0 }]],
      },
      [NODE_NAMES.httpRequest]: {
        main: [[{ node: NODE_NAMES.wait, type: "main", index: 0 }]],
      },
    },
    settings: { executionOrder: "v1" },
    pinData: {},
  });
}
