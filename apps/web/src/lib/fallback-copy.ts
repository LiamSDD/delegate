import { loadCredentialCatalog } from "@delegate/runtime";

const FALLBACK_REASONS: Record<string, string> = {
  rate_limited: "rate limited",
  server_error: "server error",
  timeout: "timed out",
  network_error: "network error",
  context_too_small: "context too small",
  tools_unsupported: "tools unsupported",
  unhealthy: "unhealthy",
  client_error: "request rejected",
  model_unavailable: "model unavailable",
  exceeds_provider_capacity: "over provider capacity",
};

export function providerDisplayName(providerId: string): string {
  return (
    loadCredentialCatalog().providers.find((provider) => provider.id === providerId)?.name ??
    providerId
  );
}

export function fallbackReasonText(reason: string, providerId: string): string {
  if (reason === "no_credit")
    return `Your ${providerDisplayName(providerId)} account has no credit.`;
  return FALLBACK_REASONS[reason] ?? reason;
}
