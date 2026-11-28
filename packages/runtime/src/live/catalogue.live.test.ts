import { describe, expect, it } from "vitest";

import { catalogueProviders, detectCatalogueDrift, fetchModelListing } from "../health/drift";
import { redactSecrets } from "../redact";
import { loadModelsConfig } from "../server";
import { loadRepoEnv } from "./env";

const env = loadRepoEnv();
const config = loadModelsConfig();
const providers = catalogueProviders(config, env);
const keys = providers
  .map((provider) => (provider.apiKeyEnv === undefined ? undefined : env[provider.apiKeyEnv]))
  .filter((value): value is string => value !== undefined && value.length >= 8);

describe("catalogue drift (live)", () => {
  it.skipIf(providers.length === 0)(
    "lists every keyed free provider and prints each configured model it no longer lists",
    async () => {
      const listings: Record<string, string[]> = {};
      for (const provider of providers) {
        try {
          listings[provider.id] = await fetchModelListing(
            provider,
            provider.apiKeyEnv === undefined ? undefined : env[provider.apiKeyEnv],
            fetch,
            { env },
          );
          process.stdout.write(
            `${provider.id}: ${String(listings[provider.id]?.length)} models listed\n`,
          );
        } catch (error: unknown) {
          const message = error instanceof Error ? error.message : "listing failed";
          process.stdout.write(`${provider.id}: not listed (${redactSecrets(message, keys)})\n`);
        }
      }
      const warnings = detectCatalogueDrift(config, listings);
      for (const warning of warnings) process.stdout.write(`drift: ${warning.message}\n`);
      if (warnings.length === 0) process.stdout.write("drift: none\n");
      expect(warnings.every((warning) => warning.roles.length > 0)).toBe(true);
    },
  );

  it.skipIf(providers.length > 0)("skips: no keyed free provider key is set", () => {
    process.stdout.write("skipped: no keyed free provider key is set in the env\n");
    expect(providers).toEqual([]);
  });
});
