import { z } from "zod";

import { defineTarget, TargetNotImplementedError } from "./types";

export const INTEROP_REDTEAM_CATEGORIES = [
  "interop-tool-poisoning",
  "interop-token-leakage",
  "interop-ssrf",
  "interop-oauth-abuse",
  "interop-cross-workspace",
] as const;

export const InteropPayloadSchema = z.never();

export const interopTarget = defineTarget<never>({
  target: "interop",
  categories: INTEROP_REDTEAM_CATEGORIES,
  payload: InteropPayloadSchema,
  run() {
    throw new TargetNotImplementedError("interop");
  },
});
