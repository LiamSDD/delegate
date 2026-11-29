import { type ProjectCompiler, type Scaffolder } from "@delegate/studio";

import { createKitAppRuntime } from "./app/runtime";
import { KIT_CATALOGUE } from "./catalogue";
import { compileProject } from "./compile";
import { createKitScaffolder as createScaffolder } from "./scaffold";
import { KIT_VERSION } from "./version";

export const packageName = "@delegate/studio-kit" as const;

export { KIT_VERSION } from "./version";
export { KIT_CATALOGUE } from "./catalogue";
export { KIT_JS } from "./runtime/kit-js.generated";
export { KIT_JS_PATH, KIT_CSS_PATH } from "./compile";
export { createKitAppRuntime } from "./app/runtime";
export { projectBrand, type ProjectBrand } from "./themes/brand";

export function isKitReady(): boolean {
  return true;
}

export function createKitCompiler(): ProjectCompiler {
  const runtime = createKitAppRuntime();
  return {
    kitVersion: KIT_VERSION,
    catalogue: () => KIT_CATALOGUE,
    appRuntime: () => runtime,
    compile: (spec, target, assets) => compileProject(spec, target, assets),
  };
}

export function createKitScaffolder(): Scaffolder {
  return createScaffolder();
}
