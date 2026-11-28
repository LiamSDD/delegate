import { describe, expect, it } from "vitest";

import { EmbedUrlError, validateDeploymentUrl, type EmbedUrlProblem } from "./embed-url";

const PUBLIC = "93.184.216.34";
const WITH_CREDENTIALS = `https://${["user", "pass"].join(":")}@app.example.com/`;

function dns(table: Record<string, string[] | Error>) {
  const asked: string[] = [];
  const resolve = (host: string) => {
    asked.push(host);
    const entry = table[host];
    if (entry instanceof Error) return Promise.reject(entry);
    return Promise.resolve(entry ?? []);
  };
  return { asked, resolve };
}

async function problemOf(
  raw: string,
  table: Record<string, string[] | Error> = {},
): Promise<EmbedUrlProblem | "accepted"> {
  try {
    await validateDeploymentUrl(raw, dns(table).resolve);
  } catch (error) {
    if (error instanceof EmbedUrlError) return error.problem;
    throw error;
  }
  return "accepted";
}

describe("validateDeploymentUrl", () => {
  it("accepts a public https deployment and returns the parsed URL", async () => {
    const lookups = dns({ "app.example.com": [PUBLIC] });
    const url = await validateDeploymentUrl(
      " https://app.example.com/widget#/todos ",
      lookups.resolve,
    );
    expect(url.href).toBe("https://app.example.com/widget#/todos");
    expect(lookups.asked).toEqual(["app.example.com"]);
  });

  it("refuses plain http and other schemes as not https", async () => {
    expect(await problemOf("http://app.example.com", { "app.example.com": [PUBLIC] })).toBe(
      "deployment_url_not_https",
    );
    expect(await problemOf("ftp://app.example.com/", { "app.example.com": [PUBLIC] })).toBe(
      "deployment_url_not_https",
    );
  });

  it("refuses local, private and metadata hosts before resolving them", async () => {
    for (const raw of [
      "https://localhost",
      "https://10.0.0.1",
      "https://169.254.169.254",
      "https://[fd00::1]/",
      "https://metadata.google.internal/",
      "https://2130706433/",
      "http://localhost/",
    ])
      expect(await problemOf(raw), raw).toBe("deployment_url_private");
  });

  it("refuses a public name that resolves to a private address, or does not resolve", async () => {
    expect(await problemOf("https://app.example.com", { "app.example.com": ["fd00::1"] })).toBe(
      "deployment_url_private",
    );
    expect(
      await problemOf("https://app.example.com", { "app.example.com": [PUBLIC, "10.0.0.1"] }),
    ).toBe("deployment_url_private");
    expect(await problemOf("https://app.example.com", { "app.example.com": [] })).toBe(
      "deployment_url_invalid",
    );
    expect(
      await problemOf("https://app.example.com", { "app.example.com": new Error("SERVFAIL") }),
    ).toBe("deployment_url_invalid");
  });

  it("refuses credentials, odd ports, IP literals, long and malformed URLs as invalid", async () => {
    const ok = { "app.example.com": [PUBLIC] };
    expect(await problemOf(WITH_CREDENTIALS, ok)).toBe("deployment_url_invalid");
    expect(await problemOf("https://app.example.com:22/", ok)).toBe("deployment_url_invalid");
    expect(await problemOf(`https://${PUBLIC}/`, ok)).toBe("deployment_url_invalid");
    expect(await problemOf("not a url", ok)).toBe("deployment_url_invalid");
    expect(await problemOf(`https://app.example.com/${"a".repeat(2100)}`, ok)).toBe(
      "deployment_url_invalid",
    );
  });

  it("names the problem in plain words and never fetches the address", async () => {
    let fetched = false;
    const original = globalThis.fetch;
    globalThis.fetch = () => {
      fetched = true;
      return Promise.reject(new Error("no fetch"));
    };
    try {
      await validateDeploymentUrl(
        "https://app.example.com/",
        dns({ "app.example.com": [PUBLIC] }).resolve,
      );
      await expect(
        validateDeploymentUrl(
          "https://app.example.com/",
          dns({ "app.example.com": ["10.0.0.1"] }).resolve,
        ),
      ).rejects.toThrow(/private, loopback, link-local or metadata address/);
    } finally {
      globalThis.fetch = original;
    }
    expect(fetched).toBe(false);
  });
});
