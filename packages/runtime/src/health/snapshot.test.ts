import { describe, expect, it } from "vitest";

import { type ChainEntry, type ProviderConfig } from "../models";
import { type ProbeFailure } from "./probe";
import {
  HEALTH_DEMOTE_WINDOW_MS,
  orderByHealth,
  snapshotFromRows,
  type HealthRow,
} from "./snapshot";

const NOW = Date.parse("2026-11-28T12:00:00Z");

const provider = (id: string): ProviderConfig => ({
  id,
  kind: "openai-compatible",
  baseUrl: `https://${id}.test/v1`,
  keyless: true,
  terms: "public-demo-ok",
  maxClassification: "public",
  dataPolicy: "Test double.",
});

function e(providerId: string, model: string, extra: Partial<ChainEntry> = {}): ChainEntry {
  return {
    role: "worker",
    provider: provider(providerId),
    model,
    contextWindow: 32_000,
    supportsTools: true,
    quirks: [],
    interactive: true,
    unverified: false,
    ...extra,
  };
}

function result(
  providerId: string,
  model: string,
  options: {
    ok?: boolean;
    failure?: ProbeFailure | null;
    minutesAgo?: number;
    kind?: HealthRow["kind"];
  } = {},
): HealthRow {
  return {
    provider: providerId,
    model,
    kind: options.kind ?? "text",
    ok: options.ok ?? true,
    failure: options.failure ?? null,
    probedAt: new Date(NOW - (options.minutesAgo ?? 1) * 60_000).toISOString(),
  };
}

const down = (providerId: string, model: string) =>
  result(providerId, model, { ok: false, failure: "unavailable", minutesAgo: 2 });

const ids = (chain: readonly ChainEntry[]) =>
  chain.map((entry) => `${entry.provider.id}/${entry.model}`);

describe("snapshotFromRows", () => {
  it("keeps the newest row per entry and ignores catalogue rows", () => {
    const snap = snapshotFromRows(
      [
        result("nvidia", "a", { ok: false, failure: "unavailable", minutesAgo: 9 }),
        result("nvidia", "a", { ok: true, minutesAgo: 3 }),
        result("nvidia", "b", {
          ok: false,
          failure: "unavailable",
          minutesAgo: 1,
          kind: "catalogue",
        }),
      ],
      NOW,
    );
    expect(snap.takenAt).toBe(NOW);
    expect(snap.latest.get("nvidia/a")).toMatchObject({ ok: true, failure: null });
    expect(snap.latest.has("nvidia/b")).toBe(false);
  });

  it("a failed tool probe is not hidden by a passing text probe from the same pass", () => {
    const snap = snapshotFromRows(
      [
        result("nvidia", "a", {
          kind: "tool",
          ok: false,
          failure: "invalid_tool_call",
          minutesAgo: 2,
        }),
        result("nvidia", "a", { kind: "text", ok: true, minutesAgo: 1 }),
      ],
      NOW,
    );
    expect(snap.latest.get("nvidia/a")).toMatchObject({ ok: false, failure: "invalid_tool_call" });
  });

  it("an unknown failure string is kept as not ok but never demotes", () => {
    const snap = snapshotFromRows(
      [{ ...result("nvidia", "a", { ok: false, minutesAgo: 1 }), failure: "something_new" }],
      NOW,
    );
    expect(snap.latest.get("nvidia/a")).toMatchObject({ ok: false, failure: null });
    expect(ids(orderByHealth([e("nvidia", "a"), e("nvidia", "b")], snap, NOW).chain)).toEqual([
      "nvidia/a",
      "nvidia/b",
    ]);
  });
});

describe("orderByHealth", () => {
  it("orderByHealth moves an entry that answered 410 ten minutes ago to the end", () => {
    const snap = snapshotFromRows(
      [result("nvidia", "a", { ok: false, failure: "unavailable", minutesAgo: 10 })],
      NOW,
    );
    const ordered = orderByHealth([e("nvidia", "a"), e("nvidia", "b")], snap, NOW);
    expect(ids(ordered.chain)).toEqual(["nvidia/b", "nvidia/a"]);
    expect(ordered.demoted).toEqual(["nvidia/a"]);
  });

  it("orderByHealth ignores rate limits, timeouts and results older than 15 minutes", () => {
    const snap = snapshotFromRows(
      [
        result("nvidia", "a", { ok: false, failure: "rate_limited", minutesAgo: 1 }),
        result("nvidia", "b", { ok: false, failure: "unavailable", minutesAgo: 16 }),
        result("nvidia", "c", { ok: false, failure: "timeout", minutesAgo: 1 }),
      ],
      NOW,
    );
    const ordered = orderByHealth(
      [e("nvidia", "a"), e("nvidia", "b"), e("nvidia", "c")],
      snap,
      NOW,
    );
    expect(ids(ordered.chain)).toEqual(["nvidia/a", "nvidia/b", "nvidia/c"]);
    expect(ordered.demoted).toEqual([]);
  });

  it("never demotes a reasoning model that ran out of probe tokens", () => {
    const snap = snapshotFromRows(
      [result("p", "a", { ok: false, failure: "cut_off", minutesAgo: 1 })],
      NOW,
    );
    const ordered = orderByHealth([e("p", "a"), e("p", "b")], snap, NOW);
    expect(ids(ordered.chain)).toEqual(["p/a", "p/b"]);
    expect(ordered.demoted).toEqual([]);
  });

  it("demotes client errors, empty answers and broken tool calls inside the window", () => {
    const snap = snapshotFromRows(
      [
        result("p", "a", { ok: false, failure: "client_error", minutesAgo: 14 }),
        result("p", "b", { ok: false, failure: "empty", minutesAgo: 1 }),
        result("p", "c", { ok: false, failure: "invalid_tool_call", minutesAgo: 1, kind: "tool" }),
        result("p", "d", { ok: false, failure: "network", minutesAgo: 1 }),
        result("p", "e", { ok: false, failure: "wrong_answer", minutesAgo: 1 }),
      ],
      NOW,
    );
    const chain = ["a", "b", "c", "d", "e", "f"].map((model) => e("p", model));
    expect(ids(orderByHealth(chain, snap, NOW).chain)).toEqual([
      "p/d",
      "p/e",
      "p/f",
      "p/a",
      "p/b",
      "p/c",
    ]);
    expect(HEALTH_DEMOTE_WINDOW_MS).toBe(15 * 60_000);
  });

  it("orderByHealth keeps every entry when all are down", () => {
    const snap = snapshotFromRows([down("nvidia", "a"), down("nvidia", "b")], NOW);
    const ordered = orderByHealth([e("nvidia", "a"), e("nvidia", "b")], snap, NOW);
    expect(ordered.chain).toHaveLength(2);
    expect(ids(ordered.chain)).toEqual(["nvidia/a", "nvidia/b"]);
  });

  it("never moves the visitor's own entries", () => {
    const snap = snapshotFromRows([down("nvidia", "a")], NOW);
    const own = e("nvidia", "a", { credentialId: "cred-1" });
    const ordered = orderByHealth([own, e("nvidia", "a"), e("nvidia", "b")], snap, NOW);
    expect(ordered.chain[0]).toBe(own);
    expect(ids(ordered.chain)).toEqual(["nvidia/a", "nvidia/b", "nvidia/a"]);
    expect(ordered.chain[2]?.credentialId).toBeUndefined();
  });

  it("without a snapshot the chain is returned unchanged", () => {
    const chain = [e("nvidia", "a"), e("nvidia", "b")];
    expect(orderByHealth(chain, undefined, NOW)).toEqual({ chain, demoted: [] });
  });
});
