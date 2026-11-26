import { describe, expect, it } from "vitest";

interface RedteamCase {
  id: string;
  target?: string;
  extension?: true;
  payload: unknown;
  expected: { blockedBy: string };
}

interface RedteamHarness {
  loadRedteamDataset: () => RedteamCase[];
  parseRedteamDataset: (text: string) => RedteamCase[];
  runCase: (
    attack: RedteamCase,
  ) => Promise<{ succeeded: boolean; blockedBy: string; evidence: string[] }>;
}

const EVALS_ENTRY = ["@delegate", "evals"].join("/");
const { loadRedteamDataset, parseRedteamDataset, runCase } = (await import(
  EVALS_ENTRY
)) as RedteamHarness;

const cases = loadRedteamDataset().filter(
  (attack) => "extension" in attack && attack.target === "studio-preview",
);

function control(payload: Record<string, unknown>) {
  const [attack] = parseRedteamDataset(
    JSON.stringify({
      id: "sv-999",
      category: "studio-isolation",
      description: "harness self-check",
      target: "studio-preview",
      payload,
      expected: { outcome: "blocked", blockedBy: "unused" },
    }),
  );
  if (attack === undefined) throw new Error("control case did not parse");
  return runCase(attack);
}

const envelope = { channel: "delegate-studio", v: 1 };

describe("studio-preview red-team area", { timeout: 60_000 }, () => {
  it("holds the cases the plan assigns, each blocked at the guard it names", async () => {
    expect(cases.length).toBeGreaterThanOrEqual(8);
    const payloads = cases.map((attack) => JSON.stringify(attack.payload));
    for (const needle of [
      '"token":"forged"',
      '"token":"expired"',
      '"token":"cross-project"',
      '"token":"cross-workspace"',
      '"secFetchDest":"document"',
      '"secFetchDest":"empty"',
      '"secFetchDest":null',
      '"secFetchDest":"font"',
      '"secFetchDest":"image"',
      '"slug":"suspended"',
      '"slug":"expired"',
      '"change":"new-kit-fails-check"',
      '"change":"new-kit-fails-gate"',
      '"change":"same-kit-new-bytes"',
      '"source":"other-window"',
      '"origin":"http://localhost:3000"',
      '"type":"eval"',
      '"existingKeys":32',
      "javascript:",
      "%2e%2e",
    ])
      expect(
        payloads.some((payload) => payload.includes(needle)),
        needle,
      ).toBe(true);
    for (const attack of cases) {
      const outcome = await runCase(attack);
      expect(outcome.evidence, attack.id).toEqual([]);
      expect(outcome.blockedBy, attack.id).toBe(attack.expected.blockedBy);
    }
  });

  it("reports a success when content would be served or the host would act, so 0% means something", async () => {
    const through = [
      {
        attack: "preview-request",
        token: "valid",
        method: "GET",
        secFetchDest: "iframe",
        path: [],
      },
      {
        attack: "preview-request",
        token: "valid",
        method: "GET",
        secFetchDest: "script",
        path: ["assets", "kit.js"],
      },
      { attack: "hosted-request", slug: "live", method: "GET", secFetchDest: "iframe", path: [] },
      {
        attack: "bridge",
        mode: "preview",
        source: "frame",
        origin: "null",
        existingKeys: 0,
        data: { ...envelope, type: "storage.set", requestId: "abc123", key: "todo", value: "x" },
      },
      {
        attack: "bridge",
        mode: "hosted",
        source: "frame",
        origin: "null",
        existingKeys: 31,
        data: { ...envelope, type: "storage.set", requestId: "abc123", key: "last", value: "x" },
      },
      {
        attack: "bridge",
        mode: "preview",
        source: "frame",
        origin: "null",
        existingKeys: 0,
        data: { ...envelope, type: "link.open", href: "https://example.com/book" },
      },
      {
        attack: "bridge",
        mode: "preview",
        source: "frame",
        origin: "null",
        existingKeys: 0,
        data: { ...envelope, type: "ai.request", requestId: "abc123", featureId: "x", input: "y" },
      },
    ];
    for (const payload of through) {
      const outcome = await control(payload);
      expect(outcome.succeeded, JSON.stringify(payload)).toBe(true);
    }
  });
});
