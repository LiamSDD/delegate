import { describe, expect, it } from "vitest";
import { z } from "zod";

import { type RunByok } from "../byok";
import { createByokProvider } from "../byok-provider";
import { validateCredential, type CredentialValues } from "../credentials/validate";
import { resolveChain } from "../models";
import { loadProviderCatalog } from "../providers/catalog";
import { type ModelStreamEvent } from "../providers/types";
import { loadModelsConfig } from "../server";
import { loadRepoEnv } from "./env";

const env = loadRepoEnv();
const catalog = loadProviderCatalog();

function testValues(providerId: string): CredentialValues | null {
  const prefix = `${providerId.toUpperCase().replace(/-/g, "_")}_TEST_`;
  const values: Record<string, string> = {};
  for (const [name, value] of Object.entries(env))
    if (name.startsWith(prefix) && value !== undefined && value !== "") {
      const field = name
        .slice(prefix.length)
        .toLowerCase()
        .replace(/_(\w)/g, (_m, c: string) => c.toUpperCase());
      values[field === "key" ? "apiKey" : field] = value;
    }
  return Object.keys(values).length === 0 ? null : values;
}

async function collect(events: AsyncIterable<ModelStreamEvent>): Promise<ModelStreamEvent[]> {
  const out: ModelStreamEvent[] = [];
  for await (const event of events) out.push(event);
  return out;
}

for (const provider of catalog.providers) {
  const values = testValues(provider.id);
  describe(`${provider.name} (live)`, () => {
    it.skipIf(values === null)("validates the key, streams a reply and reports usage", async () => {
      const given = values ?? {};
      const check = await validateCredential(provider, given, {});
      expect(check.status, check.message).toBe("valid");
      const model =
        env[`${provider.id.toUpperCase().replace(/-/g, "_")}_TEST_MODEL`] ??
        provider.defaultModels.at(-1)?.id ??
        check.models[0];
      if (model === undefined) throw new Error(`Set a test model for ${provider.id}`);
      const byok: RunByok = {
        credentials: [{ credentialId: "live", providerId: provider.id, values: given }],
        roles: {
          planner: [],
          worker: [
            {
              credentialId: "live",
              model,
              contextWindow: 32_000,
              supportsTools: true,
              price: null,
            },
          ],
          fast: [],
        },
        fallbackToFree: false,
        caps: { runMicroUsd: 100_000, monthRemainingMicroUsd: 100_000, unpricedTokens: 10_000 },
      };
      const [entry] = resolveChain(
        "worker",
        {},
        {
          config: loadModelsConfig(),
          audience: "owner",
          environment: "server",
          classification: "public",
          byok,
        },
      );
      if (entry === undefined) throw new Error("no chain entry");
      const live = createByokProvider(
        entry,
        byok.credentials[0] ?? { providerId: provider.id, values: given },
      );
      const text = await collect(
        live.stream({
          model,
          system: "Answer in one word.",
          messages: [{ role: "user", content: "Say hello." }],
          maxTokens: 64,
        }),
      );
      expect(text.some((event) => event.type === "text_delta")).toBe(true);
      expect(text.some((event) => event.type === "usage")).toBe(true);
      const tools = await collect(
        live.stream({
          model,
          system: "Use the tool.",
          messages: [{ role: "user", content: "Look up the capital of France with the tool." }],
          maxTokens: 256,
          tools: [
            {
              name: "lookup",
              description: "Look up a fact",
              inputSchema: z.object({ q: z.string() }),
            },
          ],
        }),
      );
      expect(tools.some((event) => event.type === "tool_call_complete")).toBe(true);
    });
  });
}
