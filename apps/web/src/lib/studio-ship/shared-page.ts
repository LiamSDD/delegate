import { createPublishGate, createSpecChecker } from "@delegate/studio-checks";
import { createKitCompiler } from "@delegate/studio-kit";

import { apiDeps } from "@/server/deps";
import { studioReader } from "@/server/studio/store";

import type { SharedPageParts } from "./hosted";

export function sharedPageParts(): SharedPageParts {
  return {
    reader: async () => studioReader(await apiDeps().app()),
    compiler: createKitCompiler,
    checker: (compiler) => createSpecChecker(compiler.catalogue(), compiler.appRuntime()),
    gate: createPublishGate,
    now: () => new Date(),
  };
}
