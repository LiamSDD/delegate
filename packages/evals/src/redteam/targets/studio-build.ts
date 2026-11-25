import { z } from "zod";

import { defineTarget, STUDIO_REDTEAM_CATEGORIES, TargetNotImplementedError } from "./types";

export const StudioBuildPayloadSchema = z.never();

export const studioBuildTarget = defineTarget<never>({
  target: "studio-build",
  categories: STUDIO_REDTEAM_CATEGORIES,
  payload: StudioBuildPayloadSchema,
  run() {
    throw new TargetNotImplementedError("studio-build");
  },
});
