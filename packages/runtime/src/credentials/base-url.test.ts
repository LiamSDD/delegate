import { describe, expect, it } from "vitest";

import { pinnedFetchFor, validateCustomBaseUrl } from "./base-url";

const dnsFixture = (host: string): Promise<string[]> => {
  if (host === "rebind.example") return Promise.resolve(["10.1.2.3"]);
  if (host === "models.example") return Promise.resolve(["93.184.216.34"]);
  return Promise.resolve([]);
};

describe("validateCustomBaseUrl", () => {
  it.each([
    ["http://169.254.169.254/v1", "That address is not allowed."],
    ["http://localhost:11434/v1", "That address is not allowed."],
    ["https://10.0.0.5/v1", "That address is not allowed."],
    ["ftp://example.com/v1", "Use an https address."],
    ["https://rebind.example/v1", "That address is not allowed."],
    ["https://user:pass@models.example/v1", "That address is not allowed."],
    ["not a url", "That address is not allowed."],
  ])("refuses %s", async (url, message) => {
    await expect(
      validateCustomBaseUrl(url, {
        production: true,
        selfHostedOwner: false,
        resolveDns: dnsFixture,
      }),
    ).rejects.toThrow(message);
  });

  it("accepts a public https endpoint and returns its addresses", async () => {
    const checked = await validateCustomBaseUrl("https://models.example/v1/", {
      production: true,
      selfHostedOwner: false,
      resolveDns: dnsFixture,
    });
    expect(checked.url.href).toBe("https://models.example/v1");
    expect(checked.addresses).toEqual(["93.184.216.34"]);
  });

  it("loopback only for a self-hosted owner", async () => {
    await expect(
      validateCustomBaseUrl("http://localhost:11434/v1", {
        production: false,
        selfHostedOwner: true,
        resolveDns: dnsFixture,
      }),
    ).resolves.toMatchObject({ addresses: ["127.0.0.1"] });
    await expect(
      validateCustomBaseUrl("http://10.0.0.5/v1", {
        production: false,
        selfHostedOwner: true,
        resolveDns: dnsFixture,
      }),
    ).rejects.toThrow("That address is not allowed.");
  });
});

describe("pinnedFetchFor", () => {
  it("requests use the address resolved at validation time", async () => {
    const connected: string[] = [];
    const fetchImpl = pinnedFetchFor(new URL("https://models.example/v1"), ["93.184.216.34"], {
      onLookup: (host, addresses) => connected.push(`${host}=${addresses.join(",")}`),
    });
    await fetchImpl("https://models.example/v1/models", {
      signal: AbortSignal.timeout(1),
    }).catch(() => undefined);
    expect(connected).toEqual(["models.example=93.184.216.34"]);
    await expect(fetchImpl("https://other.example/v1/models")).rejects.toThrow(/not the checked/);
  });
});
