import { z } from "zod";

import { defineTarget, STUDIO_REDTEAM_CATEGORIES, TargetNotImplementedError } from "./types";

export const StudioCodePayloadSchema = z.never();

export const studioCodeTarget = defineTarget<never>({
  target: "studio-code",
  categories: STUDIO_REDTEAM_CATEGORIES,
  payload: StudioCodePayloadSchema,
  run() {
    throw new TargetNotImplementedError("studio-code");
  },
});
