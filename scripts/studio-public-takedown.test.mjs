import { readFileSync } from "node:fs";

import { describe as suite, expect, it } from "vitest";

import { describe, parseArgs, statementFor } from "./studio-public-takedown.mjs";

const SLUG = "AbCdEfGhIjKlMnOpQrStUv";

suite("studio public takedown script", () => {
  it("parses takedown, restore and sweep and refuses anything else", () => {
    expect(parseArgs(["takedown", SLUG, "phishing", "lure"])).toEqual({
      ok: true,
      action: "takedown",
      slug: SLUG,
      reason: "phishing lure",
    });
    expect(parseArgs(["restore", SLUG])).toEqual({ ok: true, action: "restore", slug: SLUG });
    expect(parseArgs(["sweep"])).toEqual({ ok: true, action: "sweep" });
    expect(parseArgs(["takedown", SLUG]).ok).toBe(false);
    expect(parseArgs(["takedown", "'; drop table runs; --", "x"]).ok).toBe(false);
    expect(parseArgs(["delete", SLUG]).ok).toBe(false);
  });

  it("calls only the definer functions, with parameters", () => {
    expect(statementFor({ action: "takedown", slug: SLUG, reason: "r" })).toEqual({
      text: "select takedown_public_link($1, $2) as done",
      params: [SLUG, "r"],
    });
    expect(statementFor({ action: "restore", slug: SLUG }).text).toContain(
      "restore_public_link($1)",
    );
    expect(statementFor({ action: "sweep" }).text).toContain("run_public_link_sweep()");
  });

  it("reports the outcome in plain words", () => {
    expect(describe({ action: "takedown", slug: SLUG }, { done: true })).toContain("Taken down");
    expect(describe({ action: "restore", slug: SLUG }, { done: false })).toContain("No suspended");
    expect(describe({ action: "sweep" }, { expired_links: 2, deleted_links: 1 })).toBe(
      "Expired 2 links and deleted 1 older ones.",
    );
  });

  it("documents the one-line SQL alternatives", () => {
    const source = readFileSync(new URL("./studio-public-takedown.mjs", import.meta.url), "utf8");
    expect(source).toContain("SELECT takedown_public_link('<slug>', '<reason>')");
    expect(source).toContain("SELECT restore_public_link('<slug>')");
  });
});
