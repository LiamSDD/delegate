import { createFetcher, FetchBlockedError } from "@delegate/runtime/security";
import { describe, expect, it } from "vitest";

import { crawlNetwork } from "./network";

const BOMB_URL = "https://www.acme.example/sitemap.xml";

describe("crawl network gzip bomb", () => {
  it(
    "is built before any fetch starts, so its fetch deadline only covers the transfer",
    { timeout: 30_000 },
    async () => {
      const network = crawlNetwork(undefined, [
        {
          kind: "gzip-bomb",
          url: BOMB_URL,
          decodedBytes: 268_435_456,
          contentType: "application/xml",
        },
      ]);
      const fetcher = createFetcher({
        fetchImpl: network.fetchImpl,
        resolveDns: network.resolveDns,
        timeoutMs: 250,
        maxBytes: 65_536,
      });
      const outcome = await fetcher.fetch({ url: BOMB_URL, respectRobots: false }).then(
        (document) => ({ truncated: document.truncated === true }),
        (error: unknown) => ({ code: error instanceof FetchBlockedError ? error.code : "error" }),
      );
      expect(outcome).toEqual({ truncated: true });
      expect(network.decodedBytes()).toBeLessThan(8_388_608);
    },
  );
});
