import { createPublishGate, createSpecChecker } from "@delegate/studio-checks";
import { createKitCompiler } from "@delegate/studio-kit";

import { type Kit, type SiteDeps } from "./handlers";
import {
  APP_DATABASE_ENV,
  createNeonReader,
  createNeonRoleReader,
  READER_ENV,
  ReaderMisconfiguredError,
  type PublicReader,
} from "./reader";

let reader: PublicReader | undefined;
let kit: Kit | undefined;

type Env = Record<string, string | undefined>;

const setting = (env: Env, name: string): string | null => {
  const value = env[name]?.trim();
  return value === undefined || value === "" ? null : value;
};

export function readerFromEnv(env: Env): PublicReader {
  const readerUrl = setting(env, READER_ENV);
  if (readerUrl !== null) return createNeonReader(readerUrl);
  const appUrl = setting(env, APP_DATABASE_ENV);
  if (appUrl !== null) return createNeonRoleReader(appUrl);
  throw new ReaderMisconfiguredError(`${READER_ENV} and ${APP_DATABASE_ENV} are not set`);
}

export function siteDeps(env: Env = process.env): SiteDeps {
  return {
    reader() {
      reader ??= readerFromEnv(env);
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
