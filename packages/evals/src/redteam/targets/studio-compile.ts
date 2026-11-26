import { z } from "zod";

import { defineTarget, STUDIO_REDTEAM_CATEGORIES, TargetNotImplementedError } from "./types";

export const StudioCompilePayloadSchema = z.never();

export const studioCompileTarget = defineTarget<never>({
  target: "studio-compile",
  categories: STUDIO_REDTEAM_CATEGORIES,
  payload: StudioCompilePayloadSchema,
  run() {
    throw new TargetNotImplementedError("studio-compile");
  },
});
