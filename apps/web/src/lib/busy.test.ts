import { describe, expect, it } from "vitest";

import { busyMessage } from "./busy";

describe("busyMessage", () => {
  it("says the service is busy and names the wait, rounded up to whole minutes", () => {
    expect(busyMessage(1)).toBe("Busy right now. Try again in a minute.");
    expect(busyMessage(60_000)).toBe("Busy right now. Try again in a minute.");
    expect(busyMessage(60_001)).toBe("Busy right now. Try again in 2 minutes.");
    expect(busyMessage(42 * 60_000)).toBe("Busy right now. Try again in 42 minutes.");
  });

  it("falls back to a minute when the wait is unknown", () => {
    expect(busyMessage(undefined)).toBe("Busy right now. Try again in a minute.");
    expect(busyMessage(Number.NaN)).toBe("Busy right now. Try again in a minute.");
  });
});
