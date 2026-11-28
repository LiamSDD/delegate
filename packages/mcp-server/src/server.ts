import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import {
  type AgentToolSummary,
  BackendError,
  type DelegateBackend,
  type ServerOptions,
} from "./backend";
import { registerTools } from "./tools/define";
import { delegateTools } from "./tools/registry";

export {
  type AgentToolSummary,
  BackendError,
  type DelegateBackend,
  type ServerOptions,
} from "./backend";
export { WAIT_DEFAULT_SECONDS, WAIT_MAX_SECONDS, WAIT_POLL_MS } from "./tools/registry";

export const SERVER_INFO = { name: "delegate", version: "0.1.0" } as const;

export const SERVER_INSTRUCTIONS =
  "Delegate runs missions (cited company research, automation audits, assistants) as governed, audited runs. Start one with start_mission, or hand a whole goal to start_autopilot, then call wait_for_run until it is terminal or a plan needs approval. Every run is visible live at its webUrl.";

export function createDelegateMcpServer(
  backend: DelegateBackend,
  options: ServerOptions,
  agents: readonly AgentToolSummary[] = [],
) {
  const server = new McpServer(SERVER_INFO, { instructions: SERVER_INSTRUCTIONS });
  registerTools(server, delegateTools(backend, options, agents));

  server.registerResource(
    "run-deliverable",
    new ResourceTemplate("delegate://runs/{runId}/deliverable", {
      list: async () => {
        const runs = await backend.listRuns(20);
        return {
          resources: runs
            .filter((run) => run.status === "completed")
            .map((run) => ({
              uri: `delegate://runs/${run.id}/deliverable`,
              name: `${run.mission}${run.target === null ? "" : ` · ${run.target}`}`,
              mimeType: "application/json",
            })),
        };
      },
    }),
    {
      title: "Run deliverable",
      description: "The final deliverable of a completed run, as JSON.",
      mimeType: "application/json",
    },
    async (uri, variables) => {
      const runId = z.uuid().safeParse(variables.runId);
      if (!runId.success) throw new BackendError("Not a run id.");
      const view = await backend.getRun(runId.data);
      const deliverable = view?.deliverable ?? null;
      if (deliverable === null) throw new BackendError("That run has no deliverable yet.");
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify(deliverable, null, 2),
          },
        ],
      };
    },
  );

  return server;
}
