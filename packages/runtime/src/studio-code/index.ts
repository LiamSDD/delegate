import { type CodeSandboxRunner } from "@delegate/studio";

import { type SandboxProvider } from "../sandbox/types";
import { createCodeSandboxRunner as createRunner, type CodeSandboxRunnerOptions } from "./runner";
import { loadCodeTemplates, type CodeTemplateCatalogue } from "./templates";

export { parseDiagnostics, cleanOutput } from "./diagnostics";
export {
  buildMediaType,
  checkCodeSource,
  checkExtensionBuild,
  checkExtensionManifest,
  EXTENSION_MANIFEST_FILE,
  checkIndexHtml,
  checkStaticBuild,
  importedModules,
} from "./guards";
export {
  CodeTemplateError,
  defaultTemplatesRoot,
  loadCodeTemplate,
  loadCodeTemplates,
  type CodeTemplateCatalogue,
  type LoadedCodeTemplate,
  type TemplateArchiveFile,
} from "./templates";
export { SERVER_PREVIEW_MS, SMOKE_HARNESS_FILE, type CodeSandboxRunnerOptions } from "./runner";

let catalogue: CodeTemplateCatalogue | null | undefined;

function sharedTemplates(): CodeTemplateCatalogue | null {
  if (catalogue === undefined) {
    try {
      catalogue = loadCodeTemplates();
    } catch {
      catalogue = null;
    }
  }
  return catalogue;
}

export function isCodeSandboxReady(): boolean {
  return sharedTemplates() !== null;
}

export function createCodeSandboxRunner(
  sandboxes: SandboxProvider,
  options: Partial<CodeSandboxRunnerOptions> = {},
): CodeSandboxRunner {
  const templates = options.templates ?? sharedTemplates() ?? loadCodeTemplates();
  return createRunner(sandboxes, { ...options, templates });
}
