import {
  StudioNotImplementedError,
  type CodeSandboxRunner,
  type CodeTemplates,
  type Diagnostic,
} from "@delegate/studio";

import { type SandboxProvider } from "../sandbox/types";

export function isCodeSandboxReady(): boolean {
  return false;
}

export function createCodeSandboxRunner(_sandboxes: SandboxProvider): CodeSandboxRunner {
  throw new StudioNotImplementedError("code sandbox runner");
}

export function loadCodeTemplates(): CodeTemplates {
  throw new StudioNotImplementedError("code templates");
}

export function parseDiagnostics(
  _source: Diagnostic["source"],
  _output: string,
): readonly Diagnostic[] {
  throw new StudioNotImplementedError("diagnostics parser");
}
