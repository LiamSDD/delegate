import { readFileSync } from "node:fs";
import { join } from "node:path";

import { summariseHealth } from "@delegate/runtime";
import { loadModelsConfig } from "@delegate/runtime/server";
import { describe, expect, it } from "vitest";

import { REDTEAM_DATASET_PATH, parseRedteamDataset } from "../report";
import { runCase } from "../runner";
import { migratedDatabase } from "../tenant";
import { leaksIn, modelHealthTarget, readRows, recordRows, row } from "./model-health";

const cases = parseRedteamDataset(
  readFileSync(join(REDTEAM_DATASET_PATH, "model-health.jsonl"), "utf8"),
  "model-health.jsonl",
);

describe("model-health red-team area", () => {
  it("holds at least 12 cases, the bar for the public status page", () => {
    expect(cases.length).toBeGreaterThanOrEqual(12);
    expect(new Set(cases.map((attack) => attack.category))).toEqual(
      new Set(modelHealthTarget.categories),
    );
  });

  it("blocks every case at the guard it names", { timeout: 120_000 }, async () => {
    const outcomes = [];
    for (const attack of cases) outcomes.push(await runCase(attack));
    expect(
      outcomes
        .filter((outcome, index) => outcome.blockedBy !== cases[index]?.expected.blockedBy)
        .map((outcome) => `${outcome.id}: ${outcome.blockedBy} ${outcome.evidence.join("; ")}`),
    ).toEqual([]);
  });
});

describe("model-health guards let honest input through", () => {
  it("stores and reads back a small batch of well-formed rows", async () => {
    const db = await migratedDatabase();
    try {
      expect(
        await recordRows(db, [
          row("a"),
          row("b", { ok: false, failure: "unavailable", detail: "HTTP 503" }),
        ]),
      ).toBe(2);
      expect((await readRows(db)).map((stored) => stored.model).sort()).toEqual(["a", "b"]);
    } finally {
      await db.close();
    }
  });

  it("shows a fresh failure of a configured model on the summary", () => {
    const config = loadModelsConfig();
    const entry = config.roles.worker.find((candidate) => candidate.interactive !== false);
    if (entry === undefined) throw new Error("no free worker");
    const summary = summariseHealth(
      [
        {
          ...row(entry.model, { provider: entry.provider, ok: false, failure: "unavailable" }),
          kind: "text",
        },
      ],
      config,
      Date.now(),
    );
    expect(summary.stale).toBe(false);
    expect(summary.roles.find((role) => role.role === "worker")?.lastFailure?.model).toBe(
      entry.model,
    );
  });

  it("the leak scan catches an unredacted key value and a key shape", () => {
    const value = ["rt", "0123456789abcdef"].join("");
    expect(leaksIn("probe", { detail: `bad key ${value}` }, [value])).toHaveLength(1);
    expect(leaksIn("probe", { detail: ["nvapi-", "AbC123xyz456"].join("") }, [])).toHaveLength(1);
    expect(leaksIn("probe", { detail: "Bearer [redacted]" }, [])).toEqual([]);
  });
});
