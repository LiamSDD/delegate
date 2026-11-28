import { describe, expect, it } from "vitest";

import * as policyModule from "./index";
import { policyLabel } from "./index";
import { PROVIDER_TERMS, PolicySchema, type Policy } from "./types";

const TIER_WORDS = /\b(?:guests?|demo)\b/i;

const policies: Policy[] = Object.values(policyModule).flatMap((value) => {
  const parsed = PolicySchema.safeParse(value);
  return parsed.success ? [parsed.data] : [];
});

describe("policy labels", () => {
  it("finds the built-in policies to check", () => {
    expect(policies.map((policy) => policy.id)).toEqual(
      expect.arrayContaining(["guest-demo", "ship-demo", "studio-ship-guest"]),
    );
  });

  it("shows every policy id, rule id and provider term without a tier word", () => {
    const ids = [
      ...policies.map((policy) => policy.id),
      ...policies.map((policy) => `${policy.id}+connectors`),
      ...policies.flatMap((policy) => policy.rules.map((rule) => rule.id ?? rule.kind)),
      ...PROVIDER_TERMS,
    ];
    for (const id of ids) expect(policyLabel(id)).not.toMatch(TIER_WORDS);
  });

  it("gives stable neutral aliases and leaves other ids alone", () => {
    expect(policyLabel("guest-demo")).toBe("hosted-research");
    expect(policyLabel("guest-demo+connectors")).toBe("hosted-research+connectors");
    expect(policyLabel("ship-demo")).toBe("ship-patch-only");
    expect(policyLabel("public-demo-providers")).toBe("hosted-providers");
    expect(policyLabel("public-demo-ok")).toBe("public-ok");
    for (const id of ["owner-research", "ship-connected", "builtin", "studio-code", "zero-spend"])
      expect(policyLabel(id)).toBe(id);
  });

  it("rewrites ids inside a sentence recorded before the labels existed", () => {
    expect(
      policyLabel("Policy ship-demo denies pull requests here: Tool github.open_pr is not allowed"),
    ).toBe("Policy ship-patch-only denies pull requests here: Tool github.open_pr is not allowed");
    expect(policyLabel("rule public-demo-providers in guest-demo")).toBe(
      "rule hosted-providers in hosted-research",
    );
    expect(policyLabel("my-guest-demo-notes")).toBe("my-guest-demo-notes");
  });
});
