import { z } from "zod";

import { defineTarget, STUDIO_REDTEAM_CATEGORIES, TargetNotImplementedError } from "./types";

export const StudioFullstackPayloadSchema = z.never();

export const studioFullstackTarget = defineTarget<never>({
  target: "studio-fullstack",
  categories: STUDIO_REDTEAM_CATEGORIES,
  payload: StudioFullstackPayloadSchema,
  run() {
    throw new TargetNotImplementedError("studio-fullstack");
  },
});
