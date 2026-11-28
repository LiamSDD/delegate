import { API_BASE_PATH } from "@delegate/sdk/contract";

import { isInteropEnabled } from "@/flags";

import {
  addWebhookEndpoint,
  deleteWebhookEndpoint,
  WEBHOOK_ENCRYPTION_KEY_MISSING_MESSAGE,
  WebhookEndpointError,
} from "../webhooks/endpoints";
import { webhookRuntime } from "../webhooks/runtime";
import { V1Error } from "./errors";
import type { V1Context, V1Deps, V1Result } from "./handlers";

export const REST_HOOK_DESCRIPTION = "REST Hook subscription";

function hooksOn(deps: V1Deps): void {
  const on =
    deps.interop !== undefined &&
    isInteropEnabled("standardWebhooks", deps.interop.env, deps.interop.flags);
  if (!on)
    throw new V1Error("not_found", "REST Hook subscriptions are not available on this deployment.");
}

function hookError(error: WebhookEndpointError): V1Error {
  switch (error.code) {
    case "invalid_url":
      return new V1Error("invalid_url", error.message);
    case "duplicate":
      return new V1Error("endpoint_exists", error.message);
    case "limit":
      return new V1Error("endpoint_limit", error.message);
    case "encryption_key_missing":
      return new V1Error("unavailable", error.message);
    case "not_found":
      return new V1Error("not_found", error.message);
  }
}

export async function subscribeHook(
  ctx: V1Context<"subscribeHook">,
): Promise<V1Result<"subscribeHook">> {
  hooksOn(ctx.deps);
  const runtime = webhookRuntime();
  const box = runtime.box();
  if (box === null) throw new V1Error("unavailable", WEBHOOK_ENCRYPTION_KEY_MISSING_MESSAGE);
  try {
    const { endpoint } = await addWebhookEndpoint(
      ctx.app,
      ctx.session,
      { url: ctx.body.target_url, events: [ctx.body.event], description: REST_HOOK_DESCRIPTION },
      ctx.origin,
      { box, resolveDns: runtime.resolveDns },
    );
    return {
      body: { id: endpoint.id, event: ctx.body.event, targetUrl: endpoint.url },
      headers: { Location: `${API_BASE_PATH}/hooks/${endpoint.id}` },
    };
  } catch (error) {
    if (error instanceof WebhookEndpointError) throw hookError(error);
    throw error;
  }
}

export async function unsubscribeHook(
  ctx: V1Context<"unsubscribeHook">,
): Promise<V1Result<"unsubscribeHook">> {
  hooksOn(ctx.deps);
  if (!(await deleteWebhookEndpoint(ctx.app, ctx.session, ctx.params.hookId)))
    throw new V1Error("not_found", "No hook with that id is visible to this token.");
  return { body: null };
}
