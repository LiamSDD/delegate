import { z } from "zod";

import { defineTarget, STUDIO_REDTEAM_CATEGORIES, TargetNotImplementedError } from "./types";

export const StudioShipPayloadSchema = z.never();

export const studioShipTarget = defineTarget<never>({
  target: "studio-ship",
  categories: STUDIO_REDTEAM_CATEGORIES,
  payload: StudioShipPayloadSchema,
  run() {
    throw new TargetNotImplementedError("studio-ship");
  },
});
