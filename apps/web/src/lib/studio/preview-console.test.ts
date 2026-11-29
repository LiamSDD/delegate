import { BRIDGE_CHANNEL, BRIDGE_VERSION, STUDIO_LIMITS, type CheckResult } from "@delegate/studio";
import { describe, expect, it } from "vitest";

import {
  consoleFor,
  EMPTY_CONSOLE,
  fixRequest,
  recordBrowserChecks,
  recordFrameError,
  scopeOf,
} from "./preview-console";

const HASH = "a".repeat(64);
const OTHER = "b".repeat(64);

function error(message: string, extra: Record<string, unknown> = {}) {
  return {
    channel: BRIDGE_CHANNEL,
    v: BRIDGE_VERSION,
    type: "error" as const,
    message,
    ...extra,
  };
}

describe("the preview console", () => {
  it("groups repeats, keeps the kind, line, source and block, and forgets other renderings", () => {
    let state = recordFrameError(
      EMPTY_CONSOLE,
      HASH,
      error("x is not defined", { line: 12, kind: "runtime" }),
      "home",
    );
    state = recordFrameError(state, HASH, error("x is not defined", { line: 12 }), "home");
    state = recordFrameError(
      state,
      HASH,
      error("A img could not be loaded", {
        kind: "resource",
        source: "photo.png",
        blockId: "gallery",
      }),
      "home",
    );
    const entries = consoleFor(state, HASH);
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({ kind: "runtime", line: 12, count: 2 });
    expect(entries[1]).toMatchObject({ kind: "resource", source: "photo.png", blockId: "gallery" });
    expect(consoleFor(state, OTHER)).toEqual([]);
    const moved = recordFrameError(state, OTHER, error("later"), "home");
    expect(consoleFor(moved, OTHER)).toHaveLength(1);
    expect(consoleFor(moved, HASH)).toEqual([]);
  });

  it("shows failed browser checks once per report and replaces them on the next report", () => {
    const failing: CheckResult = {
      id: "browser.overflow",
      tier: "browser",
      status: "fail",
      title: "Nothing overflows the screen",
      evidence: "The page is wider than 390 px.",
      fixable: false,
    };
    const first = recordBrowserChecks(EMPTY_CONSOLE, HASH, [
      failing,
      { ...failing, status: "pass" },
    ]);
    expect(consoleFor(first, HASH)).toHaveLength(1);
    const again = recordBrowserChecks(first, HASH, [failing]);
    expect(consoleFor(again, HASH)).toEqual([expect.objectContaining({ kind: "check", count: 1 })]);
    expect(consoleFor(recordBrowserChecks(again, HASH, []), HASH)).toEqual([]);
  });

  it("writes a precise, bounded build request and scopes it to one block when it can", () => {
    const state = recordFrameError(
      EMPTY_CONSOLE,
      HASH,
      error("Cannot read properties of null", { line: 40, blockId: "contact", kind: "runtime" }),
      "home",
    );
    const entries = consoleFor(state, HASH);
    const text = fixRequest(entries, { versionNumber: 3, pageTitle: "Home" });
    expect(text).toBe(
      'Fix this problem the preview of v3 reported on the Home page:\n- Script error: "Cannot read properties of null" (line 40, in the contact block)\nChange only what causes it and keep everything else as it is.',
    );
    expect(scopeOf(entries)).toEqual({ pageId: "home", blockId: "contact" });
    let many = EMPTY_CONSOLE;
    for (let index = 0; index < 8; index += 1)
      many = recordFrameError(many, HASH, error(`${"long ".repeat(60)}${String(index)}`), "home");
    const long = fixRequest(consoleFor(many, HASH), { versionNumber: null, pageTitle: null });
    expect(long.length).toBeLessThanOrEqual(STUDIO_LIMITS.changeRequestChars);
    expect(scopeOf(consoleFor(many, HASH))).toBeNull();
  });
});
