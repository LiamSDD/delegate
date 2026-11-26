import { z } from "zod";

import { defineTarget, STUDIO_REDTEAM_CATEGORIES, TargetNotImplementedError } from "./types";

export const StudioPublishPayloadSchema = z.never();

export const studioPublishTarget = defineTarget<never>({
  target: "studio-publish",
  categories: STUDIO_REDTEAM_CATEGORIES,
  payload: StudioPublishPayloadSchema,
  run() {
    throw new TargetNotImplementedError("studio-publish");
  },
});
