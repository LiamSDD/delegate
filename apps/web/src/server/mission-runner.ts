import type { Actor, AwaitShipApproval, BuildBatchMissionDeps, RunEvent } from "@delegate/runtime";
import type {
  AwaitStudioShipApproval,
  CustomAgentMissionDeps,
  FindInstallation,
  MissionConnections,
  ToolApprovalGate,
} from "@delegate/runtime/server";
import type {
  StudioCodeMissionDeps,
  StudioEmbedMissionDeps,
  StudioMissionDeps,
  StudioPublicMissionDeps,
} from "@delegate/studio";

import type { ExecutableMissionId } from "@/lib/m2-contract";

import type { AwaitPlanApproval } from "./plan-approval";
import type { EventDraft } from "./runs";

export interface MissionRunArgs {
  runId: string;
  missionId: ExecutableMissionId;
  input: Record<string, unknown>;
  emit: (draft: EventDraft) => Promise<void>;
  signal: AbortSignal;
  awaitPlanApproval: AwaitPlanApproval;
  awaitShipApproval?: AwaitShipApproval;
  findInstallation?: FindInstallation;
  planApprover: Actor;
  resumeFrom?: readonly RunEvent[];
  connections?: MissionConnections;
  scope?: { workspaceId: string; userId: string };
  studio?: StudioMissionDeps;
  awaitStudioShipApproval?: AwaitStudioShipApproval;
  studioCode?: StudioCodeMissionDeps;
  codeShipApprovals?: ToolApprovalGate;
  studioPublic?: StudioPublicMissionDeps;
  studioEmbed?: StudioEmbedMissionDeps;
  customAgent?: CustomAgentMissionDeps;
  buildBatch?: BuildBatchMissionDeps;
}

export type { MissionConnections };

export type MissionRunStatus = "completed" | "failed" | "yielded";

export type MissionRunner = (args: MissionRunArgs) => Promise<{ status: MissionRunStatus }>;
