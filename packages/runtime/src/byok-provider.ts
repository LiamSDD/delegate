import { type RunByok, type RunByokCaps } from "./byok";
import { authFor, baseUrlFor, type CredentialValues } from "./credentials/validate";
import { type ChainEntry } from "./models";
import { createAnthropicProvider } from "./providers/anthropic";
import { catalogProvider, endpointFromFields, loadProviderCatalog } from "./providers/catalog";
import { createOpenAICompatibleProvider } from "./providers/openai-compatible";
import { createOpenAIResponsesProvider } from "./providers/openai-responses";
import { type ModelProvider } from "./providers/types";
import { type RunBudgetLimits } from "./budget";
import { pinnedFetchFor } from "./credentials/base-url";

export const BYOK_MAX_TOKENS = 600_000;

export function byokRunBudget(caps: RunByokCaps, everyEntryUnpriced = false): RunBudgetLimits {
  return {
    maxTokens: everyEntryUnpriced ? caps.unpricedTokens : BYOK_MAX_TOKENS,
    maxMicroUsd: Math.min(caps.runMicroUsd, caps.monthRemainingMicroUsd),
  };
}

export function everyByokEntryUnpriced(byok: RunByok): boolean {
  const entries = Object.values(byok.roles).flat();
  return entries.length > 0 && entries.every((entry) => entry.price === null);
}

export function createByokProvider(
  entry: ChainEntry,
  credential: {
    providerId: string;
    values: CredentialValues;
    pinnedAddresses?: readonly string[];
    loopback?: boolean;
  },
  givenFetch?: typeof fetch,
): ModelProvider {
  const provider = catalogProvider(loadProviderCatalog(), credential.providerId);
  const values = credential.values;
  let fetchImpl = givenFetch;
  if (endpointFromFields(provider) && givenFetch === undefined) {
    if (credential.pinnedAddresses === undefined || credential.pinnedAddresses.length === 0)
      throw new Error(`The ${provider.name} address was not checked; open Settings and test it`);
    fetchImpl = pinnedFetchFor(new URL(baseUrlFor(provider, values)), credential.pinnedAddresses, {
      loopback: credential.loopback === true,
    });
  }
  const fetchOption = fetchImpl === undefined ? {} : { fetch: fetchImpl };
  switch (provider.adapter) {
    case "anthropic":
      return createAnthropicProvider({
        id: entry.provider.id,
        apiKey: values.apiKey ?? "",
        ...(values.workspaceId === undefined ? {} : { workspaceId: values.workspaceId }),
        ...fetchOption,
      });
    case "openai-responses":
      return createOpenAIResponsesProvider({
        id: entry.provider.id,
        baseUrl: baseUrlFor(provider, values),
        auth: authFor(provider, values, fetchImpl === undefined ? {} : { fetchImpl }),
        ...fetchOption,
      });
    case "openai-compatible":
      return createOpenAICompatibleProvider({
        id: entry.provider.id,
        baseUrl: baseUrlFor(provider, values),
        ...(provider.chatPath === undefined ? {} : { chatPath: provider.chatPath }),
        auth: authFor(provider, values, fetchImpl === undefined ? {} : { fetchImpl }),
        ...fetchOption,
      });
    case "sandbox":
      throw new Error(`${provider.name} is a build sandbox, not a model provider`);
  }
}
