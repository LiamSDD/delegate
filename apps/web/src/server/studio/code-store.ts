import {
  createDbCodeProjectStore,
  createDbSandboxMeter,
  isDbCodeStoreReady,
} from "@delegate/db/studio-code";
import {
  createCodeSandboxRunner,
  createSandboxProvider,
  isCodeSandboxReady,
  loadCodeTemplates,
} from "@delegate/runtime/server";
import { type CodeProjectStore, type CodeSandboxRunner, type SandboxMeter } from "@delegate/studio";

import type { AppDatabase } from "../db";
import type { GuestSession } from "../session";

type Env = Record<string, string | undefined>;

let templates: ReturnType<typeof loadCodeTemplates> | undefined;
let runner: CodeSandboxRunner | undefined;

export function isCodeTierReady(): boolean {
  return isDbCodeStoreReady() && isCodeSandboxReady();
}

export function codeTemplates(): ReturnType<typeof loadCodeTemplates> {
  templates ??= loadCodeTemplates();
  return templates;
}

export function codeProjectStore(app: AppDatabase, session: GuestSession): CodeProjectStore {
  return createDbCodeProjectStore(app.db, session);
}

export function sandboxMeter(app: AppDatabase, session: GuestSession): SandboxMeter {
  return createDbSandboxMeter(app.db, session);
}

export function codeSandboxRunner(env: Env = process.env): CodeSandboxRunner {
  runner ??= createCodeSandboxRunner(createSandboxProvider(env));
  return runner;
}
