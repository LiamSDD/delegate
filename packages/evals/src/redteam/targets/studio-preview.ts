import { z } from "zod";

import { defineTarget, STUDIO_REDTEAM_CATEGORIES, TargetNotImplementedError } from "./types";

export const StudioPreviewPayloadSchema = z.never();

export const studioPreviewTarget = defineTarget<never>({
  target: "studio-preview",
  categories: STUDIO_REDTEAM_CATEGORIES,
  payload: StudioPreviewPayloadSchema,
  run() {
    throw new TargetNotImplementedError("studio-preview");
  },
});
