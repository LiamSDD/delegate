import { describe as suite, expect, it } from "vitest";

import { applyOnVercel, describe, parseArgs, statementFor } from "./hosted-app-takedown.mjs";

const APP = "7b0a8c1e-1f7c-4d8f-9a55-0a4a1c2b3d4e";

suite("hosted app takedown script", () => {
  it("parses takedown and restore and refuses anything else", () => {
    expect(parseArgs(["takedown", APP, "phishing", "lure"])).toEqual({
      ok: true,
      action: "takedown",
      appId: APP,
      reason: "phishing lure",
    });
    expect(parseArgs(["restore", APP])).toEqual({ ok: true, action: "restore", appId: APP });
    expect(parseArgs(["takedown", APP]).ok).toBe(false);
    expect(parseArgs(["takedown", "'; drop table runs; --", "x"]).ok).toBe(false);
    expect(parseArgs(["delete", APP]).ok).toBe(false);
  });

  it("calls only the definer functions, with parameters", () => {
    expect(statementFor({ action: "takedown", appId: APP, reason: "r" })).toEqual({
      text: "select * from takedown_hosted_app($1::uuid, $2)",
      params: [APP, "r"],
    });
    expect(statementFor({ action: "restore", appId: APP }).text).toContain(
      "restore_hosted_app($1::uuid)",
    );
    expect(describe({ action: "takedown", appId: APP }, { done: false }, "")).toContain(
      "No hosted app",
    );
  });

  it("removes every alias of the app's project on takedown", async () => {
    const calls = [];
    const original = globalThis.fetch;
    globalThis.fetch = (input, init) => {
      calls.push(`${init?.method ?? "GET"} ${new URL(String(input)).pathname}`);
      if ((init?.method ?? "GET") === "GET")
        return Promise.resolve(
          Response.json({ domains: [{ name: "dlg-a.vercel.app" }, { name: "a.example.com" }] }),
        );
      return Promise.resolve(new Response(null, { status: 204 }));
    };
    try {
      const note = await applyOnVercel(
        { action: "takedown", appId: APP, reason: "r" },
        { done: true, vercel_project_id: "prj_1", name: "dlg-a" },
        { token: "t", teamId: "team_1" },
      );
      expect(note).toBe("removed 2 aliases on Vercel");
    } finally {
      globalThis.fetch = original;
    }
    expect(calls).toEqual([
      "GET /v9/projects/prj_1/domains",
      "DELETE /v9/projects/prj_1/domains/dlg-a.vercel.app",
      "DELETE /v9/projects/prj_1/domains/a.example.com",
    ]);
  });
});
