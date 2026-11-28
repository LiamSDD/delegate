import { createPublishGate, createSpecChecker } from "@delegate/studio-checks";
import { createKitCompiler } from "@delegate/studio-kit";

import { type Kit, type SiteDeps } from "./handlers";
import {
  createNeonReader,
  READER_ENV,
  ReaderMisconfiguredError,
  type PublicReader,
} from "./reader";

let reader: PublicReader | undefined;
let kit: Kit | undefined;

export function siteDeps(env: Record<string, string | undefined> = process.env): SiteDeps {
  return {
    reader() {
      if (reader !== undefined) return reader;
      const url = env[READER_ENV]?.trim();
      if (url === undefined || url === "")
        throw new ReaderMisconfiguredError(`${READER_ENV} is not set`);
      reader = createNeonReader(url);
      return reader;
    },
    kit() {
      if (kit !== undefined) return kit;
      const compiler = createKitCompiler();
      kit = {
        compiler,
        checker: createSpecChecker(compiler.catalogue(), compiler.appRuntime()),
        gate: createPublishGate(),
      };
      return kit;
    },
  };
}
