import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { phoneWidthProblems } from "@/components/control/phone-markup";
import { SiteFooter } from "@/components/site-footer";

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const { default: StatusPage } = await import("./page");

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("/status", () => {
  it("is not found while the HEALTH flag is off", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DELEGATE_HEALTH", "1");
    await expect(StatusPage()).rejects.toThrow("NOT_FOUND");
  });

  it("states what it measures and shows No checks yet without a database", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("DELEGATE_HEALTH", "1");
    vi.stubEnv("DATABASE_URL", "");
    const html = renderToString(await StatusPage());
    expect(html).toContain("Free models, last 24 hours");
    expect(html).toContain(
      "Measured by Delegate&#x27;s own probes: one short text call and one tool call per model",
    );
    expect(html).toContain(
      "Models without tool support, and providers with a daily cap or one call at a time, get the text call only.",
    );
    expect(html).toContain(
      "Models used only when a run can wait minutes for an answer are not checked.",
    );
    expect(html).toContain("No checks yet");
    expect(html).not.toMatch(/sk-|nvapi-|gsk_|csk-|AIza/);
    expect(phoneWidthProblems(html)).toEqual([]);
  });

  it("the footer links to Model status only while the page is on", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DELEGATE_HEALTH", "");
    expect(renderToString(<SiteFooter />)).not.toContain("Model status");
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("DELEGATE_HEALTH", "1");
    const html = renderToString(<SiteFooter />);
    expect(html).toContain("Model status");
    expect(html).toContain('href="/status"');
  });
});
