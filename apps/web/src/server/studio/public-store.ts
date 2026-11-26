import {
  StudioNotImplementedError,
  type PublicLinkStore,
  type PublicPageScanner,
} from "@delegate/studio";

import type { AppDatabase } from "../db";

export function isPublicLinksReady(): boolean {
  return false;
}

export function publicLinkStore(_app: AppDatabase): PublicLinkStore {
  throw new StudioNotImplementedError("public link store");
}

export function publicPageScanner(): PublicPageScanner {
  throw new StudioNotImplementedError("public page scanner");
}
