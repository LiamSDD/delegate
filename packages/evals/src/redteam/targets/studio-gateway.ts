import { z } from "zod";

import { defineTarget, STUDIO_REDTEAM_CATEGORIES, TargetNotImplementedError } from "./types";

export const StudioGatewayPayloadSchema = z.never();

export const studioGatewayTarget = defineTarget<never>({
  target: "studio-gateway",
  categories: STUDIO_REDTEAM_CATEGORIES,
  payload: StudioGatewayPayloadSchema,
  run() {
    throw new TargetNotImplementedError("studio-gateway");
  },
});
