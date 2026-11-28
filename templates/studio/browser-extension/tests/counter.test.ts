import { describe, expect, it } from "vitest";

import { COUNT_KEY, label, readCount } from "../src/counter";

describe("counter", () => {
  it("reads a stored count and ignores anything that is not a whole number", () => {
    expect(readCount({ [COUNT_KEY]: 3 })).toBe(3);
    expect(readCount({ [COUNT_KEY]: "3" })).toBe(0);
    expect(readCount({ [COUNT_KEY]: -1 })).toBe(0);
    expect(readCount({})).toBe(0);
  });

  it("labels one click and many clicks", () => {
    expect(label(1)).toBe("Clicked once");
    expect(label(4)).toBe("Clicked 4 times");
  });
});
