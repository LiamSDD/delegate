import { applyOps } from "../ops";
import { type StudioMissionDeps } from "../ports";
import { emptySpec, type ProjectSpec } from "../spec";
import {
  createFakeChecker,
  createFakeCompiler,
  createFakePublishGate,
  createFakeScaffolder,
  FAKE_KIT_VERSION,
} from "./kit";
import {
  createMemoryStudio,
  createRecordingContinuation,
  type MemoryStudioOptions,
} from "./stores";

export * from "./kit";
export * from "./parts";
export * from "./stores";

export const SAMPLE_PROJECT_ID = "11111111-1111-4111-8111-111111111111";
export const SAMPLE_BRIEF =
  "A landing page for my dog-walking business in Leeds with booking requests";

export function sampleSpec(projectId: string = SAMPLE_PROJECT_ID): ProjectSpec {
  const scaffold = createFakeScaffolder().scaffold({ projectId, brief: SAMPLE_BRIEF });
  const base = emptySpec({
    projectId,
    kitVersion: FAKE_KIT_VERSION,
    name: "Untitled",
    themeId: "paper",
  });
  const built = applyOps(base, scaffold.ops);
  if (!built.ok)
    throw new Error(`The sample scaffold is invalid: ${built.issues[0]?.message ?? ""}`);
  return built.spec;
}

export function createSequentialIds(prefix = "22222222-2222-4222-8222-"): () => string {
  let next = 0;
  return () => {
    next += 1;
    return `${prefix}${String(next).padStart(12, "0")}`;
  };
}

export function createFakeStudioDeps(options: MemoryStudioOptions = {}): StudioMissionDeps & {
  memory: ReturnType<typeof createMemoryStudio>;
  continuation: ReturnType<typeof createRecordingContinuation>;
} {
  const memory = createMemoryStudio(options);
  return {
    compiler: createFakeCompiler(),
    scaffolder: createFakeScaffolder(),
    checker: createFakeChecker(),
    gate: createFakePublishGate(),
    store: memory.store,
    quotas: memory.quotas,
    continuation: createRecordingContinuation(),
    newId: createSequentialIds(),
    ...(options.githubLogin === undefined || options.githubLogin === null
      ? {}
      : { connectedGithubLogin: options.githubLogin }),
    memory,
  };
}
