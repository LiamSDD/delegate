import { describe, expect, it } from "vitest";

import { codeRunRequest, codeThreadEntry, RUNNER_PLAN_NOTE } from "./thread";

const RUN = "66666666-6666-4666-8666-666666666666";
const HASH = "c".repeat(64);

function report(preview: unknown) {
  return {
    jobId: "job-1",
    sourceHash: HASH,
    templateId: "next-app",
    templateVersion: "1.0.0",
    round: 0,
    status: "failed",
    refusal: null,
    steps: [
      {
        step: "typecheck",
        exitCode: 2,
        durationMs: 2_000,
        timedOut: false,
        outputTail: "x".repeat(5_000),
        diagnostics: [
          {
            source: "typescript",
            path: "app/page.tsx",
            line: 3,
            column: 1,
            code: "TS2304",
            message: "Cannot find name 'x'.",
          },
        ],
      },
    ],
    cpuMsCharged: 4_000,
    preview,
  };
}

describe("a code run folded into a thread entry", () => {
  it("keeps the request, the last job's checks with a short output tail, and the visitor's notes only", () => {
    const entry = codeThreadEntry(
      {
        runId: RUN,
        input: { mode: "change", projectId: RUN, request: "Add a dark mode" },
        createdAt: "2026-11-29T10:00:00.000Z",
      },
      [
        { type: "step.started", stepId: "plan", payload: {} },
        {
          type: "agent.message",
          stepId: "plan",
          payload: { text: `${RUNNER_PLAN_NOTE} The code tier runs a fixed chain.` },
        },
        { type: "agent.message", stepId: "plan", payload: { text: "Not supported: email" } },
        { type: "studio.sandbox.reported", stepId: "verify", payload: report(null) },
      ],
    );
    expect(entry).toMatchObject({
      mode: "change",
      request: "Add a dark mode",
      finished: false,
      jobs: 1,
      cpuMsCharged: 4_000,
      notes: ["Not supported: email"],
    });
    expect(entry.checks?.steps[0]?.outputTail).toHaveLength(2_000);
    expect(entry.checks?.diagnostics[0]?.path).toBe("app/page.tsx");
  });

  it("offers a server preview only until it expires", () => {
    const preview = {
      kind: "server",
      url: "https://sb-1.vercel.run",
      expiresAt: "2026-11-29T10:15:00.000Z",
    };
    const events = [
      { type: "studio.sandbox.reported", stepId: "verify", payload: report(preview) },
    ];
    const meta = { runId: RUN, input: {}, createdAt: "2026-11-29T10:00:00.000Z" };
    expect(codeThreadEntry(meta, events, new Date("2026-11-29T10:05:00Z")).serverPreview).toEqual({
      url: "https://sb-1.vercel.run",
      expiresAt: "2026-11-29T10:15:00.000Z",
    });
    expect(
      codeThreadEntry(meta, events, new Date("2026-11-29T10:20:00Z")).serverPreview,
    ).toBeNull();
  });

  it("reads the request from a create or change input and nothing else", () => {
    expect(codeRunRequest({ mode: "create", brief: "A booking page" })).toEqual({
      mode: "create",
      request: "A booking page",
    });
    expect(codeRunRequest({ brief: 3 })).toEqual({ mode: "change", request: "" });
  });
});
