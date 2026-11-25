import { StudioNotImplementedError, type ProjectCompiler, type Scaffolder } from "@delegate/studio";

export const packageName = "@delegate/studio-kit" as const;

export const KIT_VERSION = "0.0.0" as const;

export const KIT_READY = false as const;

export function createKitCompiler(): ProjectCompiler {
  throw new StudioNotImplementedError("kit compiler");
}

export function createKitScaffolder(): Scaffolder {
  throw new StudioNotImplementedError("kit scaffolder");
}
