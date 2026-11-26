import { z } from "zod";

import { defineTarget, STUDIO_REDTEAM_CATEGORIES, TargetNotImplementedError } from "./types";

export const StudioPublicPayloadSchema = z.never();

export const studioPublicTarget = defineTarget<never>({
  target: "studio-public",
  categories: STUDIO_REDTEAM_CATEGORIES,
  payload: StudioPublicPayloadSchema,
  run() {
    throw new TargetNotImplementedError("studio-public");
  },
});
