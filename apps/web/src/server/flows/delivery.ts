import { isFlowsEnabled } from "@/flags";

import { type ApiDeps, apiError } from "../api";
import { onVercelDeployment } from "../studio/continuation";
import { flowDeps } from "./deps";
import { FlowMessageSchema } from "./queue";
import { processFlowMessage } from "./schedule";

export const FLOWS_MAX_DELIVERIES = 5;
export const FLOWS_RETRY_AFTER_SECONDS = 30;

export async function handleFlowsDelivery(
  request: Request,
  api: ApiDeps,
  env: Record<string, string | undefined> = process.env,
): Promise<Response> {
  if (!isFlowsEnabled(env) || !onVercelDeployment(env))
    return apiError(404, "not_found", "Nothing is delivered here on this deployment.");
  const { handleCallback } = await import("@vercel/queue");
  const handler = handleCallback(
    async (payload: unknown) => {
      const message = FlowMessageSchema.safeParse(payload);
      if (!message.success) {
        console.warn("flows message refused");
        return;
      }
      await processFlowMessage(message.data, flowDeps(api, env));
    },
    {
      retry: (_error, metadata) =>
        metadata.deliveryCount >= FLOWS_MAX_DELIVERIES
          ? { acknowledge: true }
          : { afterSeconds: FLOWS_RETRY_AFTER_SECONDS },
    },
  );
  return handler(request);
}
