import {
  agentRunsPath,
  apiUrl,
  cut,
  displayName,
  entryMission,
  type ExportContext,
  oneLine,
  scrubTokens,
} from "./context";
import { toYaml, type YamlValue } from "./yaml";

export const DIFY_DSL_VERSION = "0.7.0";

const START = "start";
const HTTP = "delegate";
const END = "end";

function edge(source: string, sourceType: string, target: string, targetType: string): YamlValue {
  return {
    data: { isInIteration: false, isInLoop: false, sourceType, targetType },
    id: `${source}-to-${target}`,
    source,
    sourceHandle: "source",
    target,
    targetHandle: "target",
    type: "custom",
    zIndex: 0,
  };
}

function node(id: string, x: number, data: Readonly<Record<string, YamlValue>>): YamlValue {
  return {
    data,
    height: 90,
    id,
    position: { x, y: 200 },
    positionAbsolute: { x, y: 200 },
    selected: false,
    sourcePosition: "right",
    targetPosition: "left",
    type: "custom",
    width: 244,
  };
}

function request(ctx: ExportContext): {
  variable: string;
  label: string;
  url: string;
  body: string;
} {
  if (ctx.agent !== undefined)
    return {
      variable: "message",
      label: "Message",
      url: apiUrl(ctx, agentRunsPath(ctx.agent)),
      body: `{"message": "{{#${START}.message#}}"}`,
    };
  return {
    variable: "goal",
    label: "Goal",
    url: apiUrl(ctx, "/runs"),
    body: `{"missionId": "${entryMission(ctx).id}", "input": {"goal": "{{#${START}.goal#}}"}}`,
  };
}

export function exportDifyDsl(ctx: ExportContext): string {
  const call = request(ctx);
  const name = oneLine(displayName(ctx));
  const description =
    ctx.agent === undefined
      ? "Starts a Delegate Autopilot run for a goal and returns the run, with its webUrl for the plan approval."
      : cut(
          `Sends a message to the Delegate agent ${name} and returns the run. ${oneLine(ctx.agent.description)}`,
          400,
        );
  return scrubTokens(
    toYaml({
      app: {
        description,
        icon: "🤖",
        icon_background: "#E4F0EC",
        mode: "workflow",
        name: `Delegate: ${name}`,
        use_icon_as_answer_icon: false,
      },
      dependencies: [],
      kind: "app",
      version: DIFY_DSL_VERSION,
      workflow: {
        conversation_variables: [],
        environment_variables: [],
        features: {},
        graph: {
          edges: [
            edge(START, "start", HTTP, "http-request"),
            edge(HTTP, "http-request", END, "end"),
          ],
          nodes: [
            node(START, 30, {
              desc: "",
              selected: false,
              title: "Start",
              type: "start",
              variables: [
                {
                  label: call.label,
                  max_length: 8000,
                  options: [],
                  required: true,
                  type: "paragraph",
                  variable: call.variable,
                },
              ],
            }),
            node(HTTP, 334, {
              desc: `Replace ${ctx.tokenPlaceholder} with a Delegate API token.`,
              title: "Start a Delegate run",
              type: "http-request",
              method: "post",
              url: call.url,
              authorization: {
                type: "api-key",
                config: { type: "bearer", api_key: ctx.tokenPlaceholder, header: "" },
              },
              headers: "Content-Type:application/json",
              params: "",
              body: { type: "json", data: [{ key: "", type: "text", value: call.body }] },
              timeout: { connect: 10, read: 30, write: 30 },
              retry_config: { enabled: false, max_retries: 1, retry_interval: 1000 },
            }),
            node(END, 638, {
              desc: "",
              outputs: [
                {
                  value_selector: [HTTP, "status_code"],
                  value_type: "number",
                  variable: "status_code",
                },
                { value_selector: [HTTP, "body"], value_type: "string", variable: "run" },
              ],
              selected: false,
              title: "End",
              type: "end",
            }),
          ],
          viewport: { x: 0, y: 0, zoom: 0.8 },
        },
      },
    }),
  );
}
