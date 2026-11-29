import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { GITHUB_SETUP_DOC, GitHubAppChecklist } from "@/components/github-app-setup";
import { docsRegistry } from "@/lib/docs/registry";

import { githubAppConfig } from "./github-connect";
import { githubAppStatus, isOperatorSetupVisible } from "./github-app-status";

const FULL = {
  GITHUB_APP_ID: "123",
  GITHUB_APP_PRIVATE_KEY: "-----BEGIN-----",
  GITHUB_APP_CLIENT_ID: "Iv1.abc",
  GITHUB_APP_CLIENT_SECRET: "shh",
  GITHUB_APP_SLUG: "delegate-dev",
};

describe("githubAppStatus", () => {
  it("lists all five variables and which job each one enables", () => {
    const status = githubAppStatus({ GITHUB_APP_ID: "123", GITHUB_APP_SLUG: "delegate-dev" });
    expect(status.variables.map((variable) => [variable.name, variable.set])).toEqual([
      ["GITHUB_APP_ID", true],
      ["GITHUB_APP_PRIVATE_KEY", false],
      ["GITHUB_APP_CLIENT_ID", false],
      ["GITHUB_APP_CLIENT_SECRET", false],
      ["GITHUB_APP_SLUG", true],
    ]);
    expect(status).toMatchObject({ pullRequests: false, connect: false, complete: false });
  });

  it("agrees with the Connect GitHub configuration check", () => {
    for (const env of [
      FULL,
      { ...FULL, GITHUB_APP_CLIENT_SECRET: "" },
      { ...FULL, GITHUB_APP_SLUG: "bad slug" },
    ])
      expect(githubAppStatus(env).connect).toBe(githubAppConfig(env) !== null);
    expect(githubAppStatus(FULL).complete).toBe(true);
  });

  it("is shown to operators only outside production", () => {
    expect(isOperatorSetupVisible({ NODE_ENV: "production" })).toBe(false);
    expect(isOperatorSetupVisible({ NODE_ENV: "development" })).toBe(true);
  });
});

describe("GitHubAppChecklist", () => {
  const html = renderToStaticMarkup(
    <GitHubAppChecklist
      status={githubAppStatus({ GITHUB_APP_ID: "1" })}
      origin="https://delegate.test"
    />,
  );

  it("gives the callback and setup URLs for this host and every variable", () => {
    expect(html).toContain("https://delegate.test/api/github/callback");
    expect(html).toContain("https://delegate.test/api/github/setup");
    for (const name of Object.keys(FULL)) expect(html).toContain(name);
  });

  it("says nothing about owner mode, sandboxes or other deployment flags", () => {
    expect(html).not.toMatch(/owner mode|sandbox|DELEGATE_/i);
  });

  it("links to a docs page that exists", () => {
    const [path = ""] = GITHUB_SETUP_DOC.split("#");
    const slug = path
      .replace(/^\/docs\/?/, "")
      .split("/")
      .filter(Boolean);
    expect(docsRegistry().bySlug(slug)).toBeDefined();
  });
});
