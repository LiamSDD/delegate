import {
  StudioNotImplementedError,
  type AppRuntime,
  type KitCatalogue,
  type PublishGate,
  type SpecChecker,
} from "@delegate/studio";

export const packageName = "@delegate/studio-checks" as const;

export function areChecksReady(): boolean {
  return false;
}

export function createSpecChecker(
  _catalogue: KitCatalogue,
  _appRuntime: AppRuntime | null = null,
): SpecChecker {
  throw new StudioNotImplementedError("spec checker");
}

export function createPublishGate(): PublishGate {
  throw new StudioNotImplementedError("publish gate");
}
