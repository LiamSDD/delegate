import { describe, expect, it } from "vitest";

import { fetchModelListing } from "../health/drift";
import { probeEntry } from "../health/probe";
import { type ChainEntry, type ProviderConfig } from "../models";
import { redactSecrets } from "../redact";
import { createServerProvider, loadModelsConfig } from "../server";
import { loadRepoEnv } from "./env";

const OPTIONAL_FREE_PROVIDERS = ["gemini", "openrouter", "cerebras"] as const;
const MAX_CANDIDATES = 6;
const PROBE_CONTEXT_WINDOW = 32_000;

const CANDIDATE_FILTERS: Readonly<Record<string, (id: string) => boolean>> = {
  gemini: (id) => /flash/i.test(id) && !/image|tts|audio|embed|live/i.test(id),
  openrouter: (id) => id.endsWith(":free"),
  cerebras: () => true,
};

const env = loadRepoEnv();
const config = loadModelsConfig();
const date = new Date().toISOString().slice(0, 10);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function gapMs(provider: ProviderConfig): number {
  const perMinute =
    provider.limits?.modelRequestsPerMinute ?? provider.limits?.requestsPerMinute ?? 30;
  return Math.ceil(60_000 / perMinute) + 500;
}

function candidateEntry(provider: ProviderConfig, model: string): ChainEntry {
  return {
    role: "worker",
    provider,
    model,
    contextWindow: PROBE_CONTEXT_WINDOW,
    supportsTools: true,
    quirks: [],
    interactive: true,
    unverified: true,
  };
}

function write(line: string): void {
  process.stdout.write(`${line}\n`);
}

describe(`free model discovery (live, ${date})`, () => {
  for (const id of OPTIONAL_FREE_PROVIDERS) {
    const provider = config.providers.find((candidate) => candidate.id === id);
    it(`${id}: lists models and tool-probes the free candidates`, async () => {
      expect(provider).toBeDefined();
      if (provider === undefined) return;
      const keyName = provider.apiKeyEnv ?? "";
      const key = env[keyName]?.trim() ?? "";
      if (key === "") {
        write(`${id}: skipped: ${keyName} not set`);
        return;
      }
      const filter = CANDIDATE_FILTERS[id] ?? (() => true);
      let ids: string[];
      try {
        ids = await fetchModelListing(provider, key, fetch, { env });
      } catch (error: unknown) {
        write(
          `${id}: listing failed: ${redactSecrets(error instanceof Error ? error.message : "unknown", [key])}`,
        );
        return;
      }
      const candidates = ids.filter(filter).slice(0, MAX_CANDIDATES);
      write(`\n${id}: ${String(ids.length)} models listed, probing ${String(candidates.length)}`);
      write("provider | model id | supportsTools (tool probe ok)");
      for (const [index, model] of candidates.entries()) {
        if (index > 0) await sleep(gapMs(provider));
        const entry = candidateEntry(provider, model);
        const result = await probeEntry(entry, createServerProvider(entry, env), {
          kind: "tool",
          secrets: [key],
        });
        write(
          `${id} | ${model} | ${result.ok ? `yes (${String(result.latencyMs)} ms)` : `no (${result.failure ?? "unknown"})`}`,
        );
      }
    });
  }
});
