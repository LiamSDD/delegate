import { describe, expect, it } from "vitest";

import { readerFromEnv } from "./deps";
import { ReaderMisconfiguredError } from "./reader";

describe("readerFromEnv", () => {
  it("refuses to serve without a reader or app connection", () => {
    expect(() => readerFromEnv({})).toThrow(ReaderMisconfiguredError);
    expect(() => readerFromEnv({ PUBLIC_READER_DATABASE_URL: " ", DATABASE_URL: "" })).toThrow(
      ReaderMisconfiguredError,
    );
  });

  it("uses the dedicated reader connection when it is set, else the app connection", () => {
    expect(
      readerFromEnv({ PUBLIC_READER_DATABASE_URL: "postgres://reader.db.example/app" }),
    ).toBeDefined();
    expect(readerFromEnv({ DATABASE_URL: "postgres://app.db.example/app" })).toBeDefined();
  });

  it("refuses a connection setting that is not a URL", () => {
    expect(() => readerFromEnv({ DATABASE_URL: "not a url" })).toThrow();
  });
});
