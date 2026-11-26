import {
  StudioNotImplementedError,
  type PublicStudioReader,
  type QuotaStore,
  type StudioStore,
} from "@delegate/studio";

import type { AppDatabase } from "../db";
import type { GuestSession } from "../session";

export function isStudioStoreReady(): boolean {
  return false;
}

export function studioStore(_app: AppDatabase, _session: GuestSession): StudioStore {
  throw new StudioNotImplementedError("project store");
}

export function studioReader(_app: AppDatabase): PublicStudioReader {
  throw new StudioNotImplementedError("public reader");
}

export function studioQuotas(_app: AppDatabase): QuotaStore {
  throw new StudioNotImplementedError("quota store");
}

export function connectedGithubLogin(
  _app: AppDatabase,
  _session: GuestSession,
): Promise<string | undefined> {
  return Promise.resolve(undefined);
}
