import type { ApiDeps } from "../api";
import { registerAgentBundleSection } from "../agents/bundle";
import { flowDeps } from "./deps";
import { exportAgentFlows, importAgentFlows } from "./export";

export const FLOWS_BUNDLE_SECTION = "tasks-and-workflows";

export function registerFlowsBundleSection(api: () => ApiDeps): void {
  registerAgentBundleSection(FLOWS_BUNDLE_SECTION, {
    exportFor: ({ app, session, agentId }) => exportAgentFlows(agentId, { app, session }),
    importInto: async ({ app, session, agentId }, data) => {
      await importAgentFlows(agentId, data, { app, session, deps: flowDeps(api()) });
    },
  });
}
