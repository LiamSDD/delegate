import {
  StudioNotImplementedError,
  type CodeProjectStore,
  type CodeSandboxRunner,
  type CodeTemplates,
  type SandboxMeter,
} from "@delegate/studio";

import type { AppDatabase } from "../db";
import type { GuestSession } from "../session";

export function isCodeTierReady(): boolean {
  return false;
}

export function codeTemplates(): CodeTemplates {
  throw new StudioNotImplementedError("code templates");
}

export function codeProjectStore(_app: AppDatabase, _session: GuestSession): CodeProjectStore {
  throw new StudioNotImplementedError("code project store");
}

export function sandboxMeter(_app: AppDatabase): SandboxMeter {
  throw new StudioNotImplementedError("sandbox meter");
}

export function codeSandboxRunner(): CodeSandboxRunner {
  throw new StudioNotImplementedError("code sandbox runner");
}
