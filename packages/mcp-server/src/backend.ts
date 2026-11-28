import {
  type Artifact,
  type PlanDecision,
  type RunListEntry,
  type RunView,
  type StartAutopilotRequest,
  type StartRunRequest,
} from "@delegate/sdk";

import { type StudioBackend } from "./tools/studio";

export interface AgentToolSummary {
  slug: string;
  description: string;
}

export interface DelegateBackend {
  startMission(request: StartRunRequest): Promise<{ runId: string; webUrl: string }>;
  startAutopilot(request: StartAutopilotRequest): Promise<{ runId: string; webUrl: string }>;
  getRun(runId: string): Promise<RunView | null>;
  listRuns(limit: number): Promise<RunListEntry[]>;
  decidePlan(runId: string, decision: PlanDecision): Promise<{ decision: string }>;
  getArtifact(runId: string, artifactId: string): Promise<Artifact | null>;
  runUrl(runId: string): string;
  studio?: StudioBackend;
  listAgents?(): Promise<AgentToolSummary[]>;
  runAgent?(
    slug: string,
    request: { message: string; contextId?: string },
  ): Promise<{ runId: string; webUrl: string }>;
  cancelRun?(runId: string): Promise<RunView | null>;
}

export class BackendError extends Error {
  override readonly name = "BackendError";
}

export interface ServerOptions {
  missions: readonly { id: string; title: string; description: string }[];
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  revisions?: { stateless2026?: boolean; tasks?: boolean };
  origin?: string;
  omitTools?: readonly string[];
}
