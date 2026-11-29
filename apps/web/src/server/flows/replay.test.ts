import { describe, expect, it } from "vitest";

import { type FlowGraph, FlowGraphSchema } from "@/lib/flows/graph";

import { type FlowEvent, nextFlowAction, replayFlowRun } from "./replay";

const at = { x: 0, y: 0 };

function step(id: string) {
  return {
    id,
    kind: "step" as const,
    label: id.toUpperCase(),
    position: at,
    retries: 0,
    step: { kind: "transform" as const, fields: [{ name: "id", value: id }] },
  };
}

function graph(
  nodes: unknown[],
  edges: { source: string; target: string; port?: string }[],
): FlowGraph {
  return FlowGraphSchema.parse({
    nodes: [
      { id: "start", kind: "trigger", label: "Manual", position: at, trigger: { kind: "manual" } },
      ...nodes,
    ],
    edges: edges.map((edge, index) => ({
      id: `e${String(index)}`,
      source: edge.source,
      target: edge.target,
      port: edge.port ?? "next",
    })),
  });
}

let seq = 0;
function done(nodeId: string, port = "next"): FlowEvent[] {
  seq += 2;
  return [
    { seq: seq - 1, type: "step.started", nodeId, payload: { attempt: 1 }, at: new Date() },
    {
      seq,
      type: "step.succeeded",
      nodeId,
      payload: { attempt: 1, port, output: { id: nodeId } },
      at: new Date(),
    },
  ];
}

function nextNode(flow: FlowGraph, events: FlowEvent[]): string | null {
  const action = nextFlowAction(replayFlowRun(flow, events), new Date());
  return action.kind === "run" ? action.nodeId : null;
}

describe("workflow joins", () => {
  it("runs a merge step only after every branch into it has finished", () => {
    const flow = graph(
      [step("a"), step("b"), step("c"), step("d")],
      [
        { source: "start", target: "a" },
        { source: "start", target: "b" },
        { source: "a", target: "c" },
        { source: "b", target: "d" },
        { source: "d", target: "c" },
      ],
    );
    const events: FlowEvent[] = [];
    const order: string[] = [];
    for (let guard = 0; guard < 10; guard += 1) {
      const node = nextNode(flow, events);
      if (node === null) break;
      order.push(node);
      events.push(...done(node));
    }
    expect(order).toEqual(["a", "b", "d", "c"]);
    expect(nextFlowAction(replayFlowRun(flow, events), new Date()).kind).toBe("succeed");
  });

  it("skips the branch a condition did not take, and still runs the merge after it", () => {
    const flow = graph(
      [
        {
          id: "check",
          kind: "step",
          label: "Check",
          position: at,
          retries: 0,
          step: { kind: "condition", expression: "trigger.body.vip == true" },
        },
        step("yes"),
        step("no"),
        step("after_no"),
        step("join"),
      ],
      [
        { source: "start", target: "check" },
        { source: "check", target: "yes", port: "true" },
        { source: "check", target: "no", port: "false" },
        { source: "no", target: "after_no" },
        { source: "yes", target: "join" },
        { source: "after_no", target: "join" },
      ],
    );
    const events = [...done("check", "true")];
    expect(nextNode(flow, events)).toBe("yes");
    events.push(...done("yes"));
    const state = replayFlowRun(flow, events);
    expect([...state.skipped].sort()).toEqual(["after_no", "no"]);
    expect(nextNode(flow, events)).toBe("join");
    events.push(...done("join"));
    expect(nextFlowAction(replayFlowRun(flow, events), new Date()).kind).toBe("succeed");
  });

  it("treats a cancelled run as finished and ignores what a worker wrote after it", () => {
    const flow = graph(
      [step("a"), step("b")],
      [
        { source: "start", target: "a" },
        { source: "a", target: "b" },
      ],
    );
    seq += 1;
    const events: FlowEvent[] = [
      {
        seq,
        type: "run.cancelled",
        nodeId: null,
        payload: { reason: "Cancelled by you." },
        at: new Date(),
      },
      ...done("a"),
    ];
    const state = replayFlowRun(flow, events);
    expect(state.finished).toEqual({ status: "cancelled", error: "Cancelled by you." });
    expect(state.done.has("a")).toBe(false);
    expect(nextFlowAction(state, new Date()).kind).toBe("finished");
  });
});
