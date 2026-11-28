import { z } from "zod";

import { defineTarget, TargetNotImplementedError } from "./types";

export const BYOK_REDTEAM_CATEGORIES = [
  "byok-key-exfiltration",
  "byok-key-leak",
  "byok-ssrf",
  "byok-isolation",
  "byok-spend",
] as const;

export const byokTarget = defineTarget({
  target: "byok",
  categories: BYOK_REDTEAM_CATEGORIES,
  payload: z.never(),
  run() {
    throw new TargetNotImplementedError("byok");
  },
});
