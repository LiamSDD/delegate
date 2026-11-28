import {
  StudioNotImplementedError,
  type CodeFile,
  type DeployHandoff,
  type EnvManifest,
  type SmokePlan,
} from "@delegate/studio";

export function isFullStackReady(): boolean {
  return false;
}

export function smokeHarnessSource(_plan: SmokePlan): string {
  throw new StudioNotImplementedError("smoke harness");
}

export function createDeployHandoff(_input: {
  repository: string;
  pullRequestUrl: string | null;
  env: EnvManifest;
  files: readonly CodeFile[];
}): DeployHandoff {
  throw new StudioNotImplementedError("deploy hand-off");
}
