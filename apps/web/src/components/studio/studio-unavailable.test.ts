import { foldRun } from "@delegate/runtime";
import { STUDIO_COPY } from "@delegate/studio";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { StudioRunPanel } from "../run/studio-run-panel";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));
import { AiPanel } from "../studio-ai/ai-panel";
import { PreviewFrame } from "../studio-preview/preview-frame";
import { STUDIO_WILL_DO, StudioUnavailable } from "./studio-unavailable";

describe("Studio pages before the product exists", () => {
  it("say plainly that Studio is not available, and show no sample project", () => {
    const html = renderToString(createElement(StudioUnavailable, { reason: "off" }));
    expect(html).toContain(STUDIO_COPY.notAvailable.title);
    expect(html).toContain("Nothing on this page is simulated");
    for (const item of STUDIO_WILL_DO.slice(0, 2)) expect(html).toContain(item.slice(0, 30));
    expect(html).not.toMatch(/<iframe|lorem ipsum/i);
  });

  it("tell a switched-on deployment that the screen is still being built", () => {
    const html = renderToString(createElement(StudioUnavailable, { reason: "building" }));
    expect(html).toContain("not built yet");
    expect(html).not.toContain(STUDIO_COPY.notAvailable.title);
  });

  it("show a shared link as unavailable without describing Studio", () => {
    const html = renderToString(createElement(StudioUnavailable, { reason: "share-off" }));
    expect(html).toContain("This shared page is not available");
    expect(html).not.toContain("What Studio will do");
  });

  it("render the typed stubs of other workstreams as 'not built yet', never as a pretend preview", () => {
    const frame = renderToString(
      createElement(PreviewFrame, { source: null, path: "/", width: "desktop", selectable: false }),
    );
    expect(frame).toContain("not built yet");
    expect(frame).not.toContain("<iframe");
    expect(typeof AiPanel).toBe("function");
  });
});

describe("StudioRunPanel", () => {
  it("shows only what the event log holds", () => {
    const waiting = renderToString(
      createElement(StudioRunPanel, { runId: "r", events: [], state: null, running: true }),
    );
    expect(waiting).toContain("Waiting for the first build unit");

    const state = foldRun([
      {
        runId: "r",
        seq: 1,
        at: "2026-11-25T10:00:00.000Z",
        type: "run.created",
        payload: {
          workspaceId: "w",
          missionId: "studio",
          input: {},
          actor: { type: "guest", id: "g" },
          budget: { maxTokens: 1, maxMicroUsd: 0 },
        },
      },
      {
        runId: "r",
        seq: 2,
        at: "2026-11-25T10:00:01.000Z",
        type: "studio.unit.settled",
        payload: {
          unitId: "u_0123456789abcdef01234567",
          step: "fill",
          kind: "fill",
          source: "default",
          attempts: 4,
          modelsTried: 2,
          failures: ["no_json", "schema_invalid"],
          ops: [],
        },
      },
    ]);
    const html = renderToString(
      createElement(StudioRunPanel, { runId: "r", events: [], state, running: true }),
    );
    expect(html).toMatch(/0<!-- --> by a model, <!-- -->1<!-- --> by\s+code/);
    expect(html).toContain("not committed yet");
    expect(html).toContain("not run yet");
  });
});
