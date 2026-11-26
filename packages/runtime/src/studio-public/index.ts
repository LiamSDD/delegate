import { StudioNotImplementedError, type PublicPageScanner } from "@delegate/studio";

export function isPublicScannerReady(): boolean {
  return false;
}

export function createPublicPageScanner(): PublicPageScanner {
  throw new StudioNotImplementedError("public page scanner");
}
