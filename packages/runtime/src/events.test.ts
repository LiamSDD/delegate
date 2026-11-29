import { describe, expect, it } from "vitest";

import {
  EventOrderError,
  RUN_EVENT_TYPE_PATTERN,
  RUN_EVENT_TYPES,
  diffPlans,
  foldRun,
  parseRunEvent,
  type PlanStep,
  type RunEvent,
} from "./events";

const runId = "run_1";
const at = "2026-11-24T10:00:00.000Z";

const researchStep: PlanStep = {
  id: "s1",
  role: "researcher",
  objective: "Collect public signals about the company",
  inputs: [],
  capabilities: ["web.fetch"],
  acceptance: ["At least 5 cited sources"],
  budgetShare: 0.5,
};

const analysisStep: PlanStep = {
  id: "s2",
  role: "analyst",
  objective: "Rank automation opportunities",
  inputs: ["s1"],
  capabilities: ["artifact.write"],
  acceptance: ["Top 3 opportunities with evidence"],
  budgetShare: 0.5,
};

const usage = {
  inputTokens: 1000,
  outputTokens: 200,
  cacheReadTokens: 50,
  cacheWriteTokens: 10,
  costMicroUsd: 0,
  provider: "pollinations",
  model: "openai",
};

const STUDIO_PROJECT = "00000000-0000-4000-8000-000000000007";
const STUDIO_VERSION = "00000000-0000-4000-8000-000000000008";

const samples: Record<RunEvent["type"], unknown> = {
  "run.created": {
    type: "run.created",
    payload: {
      workspaceId: "ws_1",
      missionId: "xray",
      input: { company: "example.com" },
      actor: { type: "guest", id: "guest_1" },
      budget: { maxTokens: 200000, maxMicroUsd: 0 },
    },
  },
  "plan.proposed": { type: "plan.proposed", payload: { version: 1, steps: [researchStep] } },
  "plan.approved": {
    type: "plan.approved",
    payload: { version: 1, approvedBy: { type: "member", id: "m_1" } },
  },
  "plan.revised": {
    type: "plan.revised",
    payload: { version: 2, steps: [researchStep, analysisStep], reason: "New information" },
  },
  "step.started": { type: "step.started", stepId: "s1", payload: {} },
  "agent.spawned": {
    type: "agent.spawned",
    stepId: "s1",
    agentId: "a_1",
    payload: { role: "researcher", modelRole: "worker" },
  },
  "agent.message": {
    type: "agent.message",
    stepId: "s1",
    agentId: "a_1",
    payload: { text: "Fetching the sitemap" },
  },
  "tool.called": {
    type: "tool.called",
    stepId: "s1",
    agentId: "a_1",
    payload: {
      toolCallId: "tc_1",
      tool: "web_fetch",
      capability: "web.fetch",
      argsSummary: "GET https://example.com/sitemap.xml",
    },
  },
  "tool.result": {
    type: "tool.result",
    stepId: "s1",
    agentId: "a_1",
    payload: {
      toolCallId: "tc_1",
      tool: "web_fetch",
      ok: true,
      summary: "42 URLs",
      durationMs: 310,
    },
  },
  "policy.decided": {
    type: "policy.decided",
    stepId: "s1",
    payload: {
      toolCallId: "tc_1",
      tool: "web_fetch",
      decision: "allow",
      policyId: "guest-demo",
      reason: "No rule denied",
    },
  },
  "artifact.created": {
    type: "artifact.created",
    stepId: "s1",
    payload: { artifactId: "art_1", kind: "report", title: "X-ray", version: 1 },
  },
  "artifact.updated": {
    type: "artifact.updated",
    stepId: "s1",
    payload: { artifactId: "art_1", version: 2 },
  },
  "critic.flagged": {
    type: "critic.flagged",
    stepId: "s1",
    payload: {
      claimId: "c_1",
      claim: "Founded in 1999",
      reason: "Cited passage does not mention a year",
      severity: "warn",
    },
  },
  "approval.requested": {
    type: "approval.requested",
    stepId: "s1",
    payload: {
      approvalId: "ap_1",
      policyId: "guest-demo",
      reason: "Side effect",
      summary: "Open a PR",
    },
  },
  "approval.resolved": {
    type: "approval.resolved",
    stepId: "s1",
    payload: {
      approvalId: "ap_1",
      resolution: "approved",
      resolvedBy: { type: "member", id: "m_1" },
    },
  },
  "usage.updated": { type: "usage.updated", stepId: "s1", payload: usage },
  "step.completed": {
    type: "step.completed",
    stepId: "s1",
    payload: { outcome: "succeeded", summary: "Done", confidence: 0.8, artifactIds: ["art_1"] },
  },
  "run.completed": { type: "run.completed", payload: { summary: "Delivered" } },
  "run.failed": {
    type: "run.failed",
    payload: { error: { code: "budget_exceeded", message: "Run budget exhausted" } },
  },
  "model.fallback": {
    type: "model.fallback",
    stepId: "s1",
    payload: {
      role: "worker",
      from: { provider: "pollinations", model: "openai" },
      to: { provider: "llm7", model: "gpt-oss-120b" },
      reason: "rate_limited",
      retryAfterMs: 15000,
    },
  },
  "connector.call": {
    type: "connector.call",
    stepId: "s1",
    payload: {
      toolCallId: "tc_1",
      connectorId: "c_1",
      server: "tickets",
      tool: "search_issues",
      ok: true,
      durationMs: 120,
      bytes: 2048,
      truncated: false,
      summary: "3 results",
    },
  },
  "sandbox.command": {
    type: "sandbox.command",
    stepId: "s1",
    payload: {
      commandId: "cmd_1",
      purpose: "baseline",
      command: "npm test",
      exitCode: 1,
      durationMs: 1200,
      timedOut: false,
      output: "1 failing",
      truncated: false,
    },
  },
  "ship.approval.requested": {
    type: "ship.approval.requested",
    stepId: "s1",
    payload: {
      approvalId: "ship_1",
      mode: "pull_request",
      repo: "acme/widgets",
      base: "main",
      branch: "delegate/imp-1-add-tests",
      title: "Add tests for the parser",
      diffStat: { files: 2, additions: 30, deletions: 1 },
      patchArtifactId: "art_1",
      baseline: { command: "npm test", exitCode: 1, passed: false, durationMs: 1200 },
      after: { command: "npm test", exitCode: 0, passed: true, durationMs: 1300 },
      reason: "Opening a pull request needs human approval",
    },
  },
  "ship.approval.decided": {
    type: "ship.approval.decided",
    stepId: "s1",
    payload: {
      approvalId: "ship_1",
      decision: "approved",
      decidedBy: { type: "member", id: "m_1" },
    },
  },
  "pr.opened": {
    type: "pr.opened",
    stepId: "s1",
    payload: {
      url: "https://github.com/acme/widgets/pull/7",
      number: 7,
      repo: "acme/widgets",
      branch: "delegate/imp-1-add-tests",
      base: "main",
      commitSha: "a".repeat(40),
    },
  },
  "playbook.applied": {
    type: "playbook.applied",
    payload: {
      key: "company-xray",
      runs: 4,
      sources: [{ scope: "workspace", version: 4 }],
      entries: [
        {
          id: "pb_0a1b2c3d",
          scope: "workspace",
          kind: "source",
          polarity: "keep",
          text: "Cited wikipedia source en.wikipedia.org (1 of 1 fetched page).",
          evidence: 3,
          score: 0.7,
        },
      ],
      tokens: 26,
    },
  },
  "child.started": {
    type: "child.started",
    payload: {
      childRunId: "00000000-0000-4000-8000-000000000001",
      nodeId: "brief",
      missionId: "custom-goal",
      label: "Goal brief",
      input: { goal: "Automate support" },
      approvals: { plan: "human", sideEffects: "none" },
    },
  },
  "child.completed": {
    type: "child.completed",
    payload: {
      childRunId: "00000000-0000-4000-8000-000000000001",
      nodeId: "brief",
      missionId: "custom-goal",
      outcome: {
        status: "completed",
        summary: "Goal brief: 3 ranked actions.",
        deliverable: { artifactId: "a1", kind: "goal-brief", title: "Goal brief" },
        metrics: [{ label: "Actions", value: "3" }],
        links: [],
        needsHuman: [],
      },
      tokens: 1200,
    },
  },
  "studio.unit.settled": {
    type: "studio.unit.settled",
    stepId: "s1",
    payload: {
      unitId: "u_0123456789abcdef01234567",
      step: "fill",
      kind: "fill",
      target: { pageId: "home", blockId: "hero" },
      source: "model",
      attempts: 1,
      modelsTried: 1,
      servedBy: { provider: "nvidia", model: "nemotron" },
      failures: [],
      ops: [
        {
          op: "set_slots",
          pageId: "home",
          blockId: "hero",
          slots: { headline: "Walks your dog will love" },
          source: "model",
        },
      ],
    },
  },
  "studio.version.committed": {
    type: "studio.version.committed",
    stepId: "s1",
    payload: {
      projectId: STUDIO_PROJECT,
      versionId: STUDIO_VERSION,
      number: 1,
      parentVersionId: null,
      specHash: "a".repeat(64),
      outputHash: "b".repeat(64),
      kitVersion: "1.0.0",
      mode: "mixed",
      status: "checked",
      blocks: { total: 4, model: 3, default: 1, user: 0, sample: 0 },
      artifactId: "a2",
    },
  },
  "studio.checks.reported": {
    type: "studio.checks.reported",
    stepId: "s1",
    payload: {
      specHash: "a".repeat(64),
      outputHash: "b".repeat(64),
      round: 0,
      summary: { passed: 8, failed: 1, warned: 0, skipped: 0 },
      gate: "fail",
      failing: [{ checkId: "requirements.covered", pageId: "home" }],
      artifactId: "a3",
    },
  },
  "studio.ship.requested": {
    type: "studio.ship.requested",
    stepId: "s1",
    payload: {
      approvalId: "studio_ship_1",
      target: "share",
      projectId: STUDIO_PROJECT,
      versionId: STUDIO_VERSION,
      specHash: "a".repeat(64),
      outputHash: "b".repeat(64),
      kitVersion: "1.0.0",
      title: "Share Paws of Leeds for 7 days",
      reason: "Publishing a public page always needs human approval",
      files: 3,
      bytes: 4200,
      verdictArtifactId: "a4",
      expiresAt: "2026-12-02T10:00:00.000Z",
    },
  },
  "studio.ship.decided": {
    type: "studio.ship.decided",
    stepId: "s1",
    payload: {
      approvalId: "studio_ship_1",
      decision: "approved",
      decidedBy: { type: "guest", id: "guest_1" },
      specHash: "a".repeat(64),
    },
  },
  "studio.shipped": {
    type: "studio.shipped",
    stepId: "s1",
    payload: {
      target: "share",
      projectId: STUDIO_PROJECT,
      versionId: STUDIO_VERSION,
      specHash: "a".repeat(64),
      outputHash: "b".repeat(64),
      publication: {
        publicationId: "00000000-0000-4000-8000-000000000009",
        slug: "AbCdEfGhIjKlMnOpQrStUv",
        expiresAt: "2026-12-02T10:00:00.000Z",
      },
    },
  },
  "studio.code.unit.settled": {
    type: "studio.code.unit.settled",
    stepId: "s1",
    payload: {
      unitId: "c".repeat(64),
      step: "write",
      path: "src/App.tsx",
      action: "write",
      content: "export default function App() { return null; }\n",
      sha256: "d".repeat(64),
      source: "model",
      attempts: 1,
      modelsTried: 1,
      failures: [],
    },
  },
  "studio.code.version.committed": {
    type: "studio.code.version.committed",
    stepId: "s1",
    payload: {
      projectId: STUDIO_PROJECT,
      versionId: STUDIO_VERSION,
      number: 1,
      parentVersionId: null,
      templateId: "vite-react",
      templateVersion: "1.0.0",
      sourceHash: "a".repeat(64),
      status: "verified",
      buildHash: "b".repeat(64),
      files: { total: 4, template: 2, model: 2, default: 0, user: 0 },
    },
  },
  "studio.sandbox.reported": {
    type: "studio.sandbox.reported",
    stepId: "s1",
    payload: {
      jobId: "job-1",
      sourceHash: "a".repeat(64),
      templateId: "vite-react",
      templateVersion: "1.0.0",
      round: 0,
      status: "passed",
      refusal: null,
      steps: [
        {
          step: "typecheck",
          exitCode: 0,
          durationMs: 4_000,
          timedOut: false,
          outputTail: "",
          diagnostics: [],
        },
      ],
      cpuMsCharged: 8_000,
      preview: { kind: "static", buildHash: "b".repeat(64), files: 3, bytes: 40_000 },
    },
  },
  "studio.public.scanned": {
    type: "studio.public.scanned",
    stepId: "s1",
    payload: {
      scannerVersion: "1.0.0",
      specHash: "a".repeat(64),
      outputHash: "b".repeat(64),
      kitVersion: "1.0.0",
      verdict: "publish",
      findings: [],
    },
  },
  "studio.public.published": {
    type: "studio.public.published",
    stepId: "s1",
    payload: {
      linkId: "00000000-0000-4000-8000-000000000010",
      slug: "AbCdEfGhIjKlMnOpQrStUw",
      projectId: STUDIO_PROJECT,
      versionId: STUDIO_VERSION,
      specHash: "a".repeat(64),
      outputHash: "b".repeat(64),
      expiresAt: "2026-12-05T10:00:00.000Z",
    },
  },
  "studio.embed.scanned": {
    type: "studio.embed.scanned",
    stepId: "s1",
    payload: {
      embedId: "00000000-0000-4000-8000-000000000020",
      versionId: STUDIO_VERSION,
      outputHash: "b".repeat(64),
      scannerVersion: "1.0.0",
      verdict: "publish",
      findings: [],
    },
  },
  "studio.embed.activated": {
    type: "studio.embed.activated",
    stepId: "s1",
    payload: {
      embedId: "00000000-0000-4000-8000-000000000020",
      versionId: STUDIO_VERSION,
      outputHash: "b".repeat(64),
      files: 3,
      bytes: 40_000,
    },
  },
  "studio.embed.revoked": {
    type: "studio.embed.revoked",
    payload: { embedId: "00000000-0000-4000-8000-000000000020" },
  },
  "studio.attachments.read": {
    type: "studio.attachments.read",
    payload: {
      files: [
        {
          sha256: "c".repeat(64),
          name: "menu.pdf",
          mediaType: "application/pdf",
          kind: "document",
          format: "PDF",
          bytes: 12_000,
          status: "read",
          charsUsed: 1_200,
          facts: 1,
          injectionSuspected: false,
        },
      ],
      facts: [
        {
          file: "c".repeat(64),
          claim: "The cafe opens at 8am.",
          quote: "Open daily from 8am",
          trust: "untrusted",
        },
      ],
    },
  },
  "integration.resume.requested": {
    type: "integration.resume.requested",
    payload: {
      provider: "gohighlevel",
      url: "https://services.leadconnectorhq.com/workflows/resume",
      origin: "https://delegate.example",
      extras: { locationId: "loc", contactId: "con", workflowId: "wf" },
    },
  },
  "integration.resume.refused": {
    type: "integration.resume.refused",
    payload: {
      provider: "gohighlevel",
      host: "attacker.example",
      reason: "The resume URL must be on a HighLevel host.",
    },
  },
  "build.item.queued": {
    type: "build.item.queued",
    stepId: "queue",
    payload: { key: "opportunity-o1", position: 1 },
  },
  "build.item.started": {
    type: "build.item.started",
    stepId: "dispatch",
    payload: {
      key: "opportunity-o1",
      childRunId: "00000000-0000-4000-8000-000000000011",
      projectId: "00000000-0000-4000-8000-000000000012",
      templateId: "next-fullstack",
    },
  },
  "build.item.settled": {
    type: "build.item.settled",
    stepId: "dispatch",
    payload: {
      key: "opportunity-o1",
      status: "partial",
      childRunId: "00000000-0000-4000-8000-000000000011",
    },
  },
  "studio.code.ship.approved": {
    type: "studio.code.ship.approved",
    stepId: "approve",
    payload: {
      approvalId: "codeship-0123456789abcdef01234567",
      projectId: "00000000-0000-4000-8000-000000000021",
      versionId: "00000000-0000-4000-8000-000000000022",
      sourceHash: "a".repeat(64),
      filesHash: "b".repeat(64),
      files: 24,
      approvedBy: { type: "guest", id: "u1" },
    },
  },
  "studio.code.ship.opened": {
    type: "studio.code.ship.opened",
    stepId: "deliver",
    payload: {
      pullRequestUrl: "https://github.com/acme/app/pull/7",
      number: 7,
      repo: "acme/app",
      branch: "delegate/app-1",
      base: "main",
      commitSha: "c".repeat(40),
    },
  },
};

function envelope(seq: number, body: unknown): unknown {
  return { runId, seq, at, ...(body as Record<string, unknown>) };
}

function build(bodies: unknown[]): RunEvent[] {
  return bodies.map((body, index) => parseRunEvent(envelope(index + 1, body)));
}

describe("RunEvent", () => {
  it("lists exactly the forty-nine event types", () => {
    expect(RUN_EVENT_TYPES).toHaveLength(49);
    expect(new Set(RUN_EVENT_TYPES).size).toBe(49);
    expect(Object.keys(samples).sort()).toEqual([...RUN_EVENT_TYPES].sort());
  });

  it("names every event type in the shape the database accepts without a migration", () => {
    for (const type of RUN_EVENT_TYPES) expect(type, type).toMatch(RUN_EVENT_TYPE_PATTERN);
    for (const type of ["studio", "Studio.unit", "studio..unit", "a.b.c.d.e", "run.created; drop"])
      expect(RUN_EVENT_TYPE_PATTERN.test(type), type).toBe(false);
  });

  it.each(RUN_EVENT_TYPES)("round-trips %s through JSON", (type) => {
    const parsed = parseRunEvent(envelope(7, samples[type]));
    expect(parsed.type).toBe(type);
    const reparsed = parseRunEvent(JSON.parse(JSON.stringify(parsed)));
    expect(reparsed).toEqual(parsed);
  });

  it("rejects an invalid payload", () => {
    expect(() =>
      parseRunEvent(
        envelope(1, {
          type: "usage.updated",
          stepId: "s1",
          payload: { ...usage, inputTokens: -1 },
        }),
      ),
    ).toThrow();
    expect(() =>
      parseRunEvent(
        envelope(1, {
          type: "policy.decided",
          payload: { tool: "x", decision: "maybe", policyId: "p", reason: "r" },
        }),
      ),
    ).toThrow();
  });

  it("rejects fractional money, unknown types and bad timestamps", () => {
    expect(() =>
      parseRunEvent(
        envelope(1, {
          type: "usage.updated",
          stepId: "s1",
          payload: { ...usage, costMicroUsd: 1.5 },
        }),
      ),
    ).toThrow();
    expect(() => parseRunEvent(envelope(1, { type: "run.paused", payload: {} }))).toThrow();
    expect(() =>
      parseRunEvent({ ...(envelope(1, samples["run.completed"]) as object), at: "yesterday" }),
    ).toThrow();
  });

  it("requires stepId on step-scoped events", () => {
    expect(() => parseRunEvent(envelope(1, { type: "step.started", payload: {} }))).toThrow();
  });
});

describe("studio events", () => {
  const studioRun = [
    samples["run.created"],
    samples["plan.proposed"],
    samples["plan.approved"],
    samples["step.started"],
    samples["studio.unit.settled"],
    samples["studio.checks.reported"],
    samples["studio.version.committed"],
  ];

  it("folds settled units, the check report and the committed version", () => {
    const state = foldRun(build([...studioRun, samples["studio.unit.settled"]]));
    expect(state.studio?.units).toMatchObject({ settled: 1, model: 1, default: 0 });
    expect(state.studio?.checks?.gate).toBe("fail");
    expect(state.studio?.version).toMatchObject({ number: 1, mode: "mixed", status: "checked" });
    expect(state.status).toBe("running");
  });

  it("waits for approval on a ship request and clears it on the decision", () => {
    const waiting = foldRun(build([...studioRun, samples["studio.ship.requested"]]));
    expect(waiting.status).toBe("awaiting_approval");
    expect(waiting.pendingApprovals).toMatchObject([
      { approvalId: "studio_ship_1", policyId: "studio-ship-approval" },
    ]);
    const shipped = foldRun(
      build([
        ...studioRun,
        samples["studio.ship.requested"],
        samples["studio.ship.decided"],
        samples["studio.shipped"],
      ]),
    );
    expect(shipped.pendingApprovals).toEqual([]);
    expect(shipped.studio?.ship?.shipped?.publication?.slug).toBe("AbCdEfGhIjKlMnOpQrStUv");
  });

  it("folds code tier units, sandbox reports and public links, and refuses a link without a passing scan", () => {
    const code = foldRun(
      build([
        ...studioRun,
        samples["studio.code.unit.settled"],
        samples["studio.code.unit.settled"],
        samples["studio.sandbox.reported"],
        samples["studio.code.version.committed"],
      ]),
    );
    expect(code.studio?.code?.files).toMatchObject({ settled: 1, model: 1 });
    expect(code.studio?.code).toMatchObject({ sandboxJobs: 1, cpuMsCharged: 8_000 });
    expect(code.studio?.code?.version).toMatchObject({
      status: "verified",
      templateId: "vite-react",
    });
    const linked = foldRun(
      build([...studioRun, samples["studio.public.scanned"], samples["studio.public.published"]]),
    );
    expect(linked.studio?.public?.published?.slug).toBe("AbCdEfGhIjKlMnOpQrStUw");
    expect(() => foldRun(build([...studioRun, samples["studio.public.published"]]))).toThrow(
      EventOrderError,
    );
  });

  it("folds an embed activation only after a passing scan of the same bytes", () => {
    const active = foldRun(
      build([...studioRun, samples["studio.embed.scanned"], samples["studio.embed.activated"]]),
    );
    expect(active.studio?.embed?.activated?.outputHash).toBe("b".repeat(64));
    expect(() => foldRun(build([...studioRun, samples["studio.embed.activated"]]))).toThrow(
      EventOrderError,
    );
    const revoked = foldRun(build([...studioRun, samples["studio.embed.revoked"]]));
    expect(revoked.studio?.embed?.revoked).toBe(true);
  });

  it("refuses to ship without an approval, as an event order error", () => {
    expect(() => foldRun(build([...studioRun, samples["studio.shipped"]]))).toThrow(
      EventOrderError,
    );
    expect(() =>
      foldRun(build([...studioRun, samples["studio.ship.requested"], samples["studio.shipped"]])),
    ).toThrow(/without an approved ship request/);
  });

  it("rejects a unit whose operations are not in the closed set", () => {
    const hostile = {
      type: "studio.unit.settled",
      stepId: "s1",
      payload: {
        unitId: "u_0123456789abcdef01234567",
        step: "fill",
        kind: "fill",
        source: "model",
        attempts: 1,
        modelsTried: 1,
        failures: [],
        ops: [{ op: "add_dependency", name: "left-pad" }],
      },
    };
    expect(() => parseRunEvent(envelope(5, hostile))).toThrow();
  });
});

describe("ship events", () => {
  const shipRun = [
    samples["run.created"],
    samples["plan.proposed"],
    samples["plan.approved"],
    samples["step.started"],
    samples["sandbox.command"],
    samples["ship.approval.requested"],
  ];

  it("folds commands, the pending ship approval and the opened pull request", () => {
    const waiting = foldRun(build(shipRun));
    expect(waiting.status).toBe("awaiting_approval");
    expect(waiting.ship).toMatchObject({ commands: 1, failedCommands: 1 });
    expect(waiting.ship?.approval?.status).toBe("pending");
    expect(waiting.pendingApprovals.map((approval) => approval.approvalId)).toEqual(["ship_1"]);

    const opened = foldRun(
      build([...shipRun, samples["ship.approval.decided"], samples["pr.opened"]]),
    );
    expect(opened.status).toBe("running");
    expect(opened.pendingApprovals).toEqual([]);
    expect(opened.ship?.approval?.status).toBe("approved");
    expect(opened.ship?.pullRequest?.number).toBe(7);
  });

  it("refuses a pull request that was never approved", () => {
    expect(() => foldRun(build([...shipRun, samples["pr.opened"]]))).toThrow(EventOrderError);
    const rejected = {
      type: "ship.approval.decided",
      stepId: "s1",
      payload: {
        approvalId: "ship_1",
        decision: "rejected",
        decidedBy: { type: "system", id: "ship-timeout" },
        reason: "Timed out",
      },
    };
    expect(() => foldRun(build([...shipRun, rejected, samples["pr.opened"]]))).toThrow(
      EventOrderError,
    );
  });

  it("refuses a decision for an approval that was never requested", () => {
    expect(() =>
      foldRun(
        build([
          samples["run.created"],
          samples["plan.proposed"],
          samples["plan.approved"],
          samples["ship.approval.decided"],
        ]),
      ),
    ).toThrow(EventOrderError);
  });
});

describe("child run events", () => {
  const second = "00000000-0000-4000-8000-000000000002";
  const started = samples["child.started"];
  const completed = samples["child.completed"];
  const startedSecond = {
    type: "child.started",
    payload: {
      childRunId: second,
      nodeId: "audit",
      missionId: "automation-audit",
      label: "AI Automation Audit",
      input: { url: "https://acme.com/" },
      from: {
        contract: "brief-track",
        fromRunId: "00000000-0000-4000-8000-000000000001",
        artifactId: "a1",
      },
      approvals: { plan: "auto", sideEffects: "none" },
    },
  };

  it("folds children with their hand-off and outcome", () => {
    const state = foldRun(build([samples["run.created"], started, completed, startedSecond]));
    expect(state.status).toBe("running");
    expect(state.children.map((child) => [child.nodeId, child.outcome?.status ?? null])).toEqual([
      ["brief", "completed"],
      ["audit", null],
    ]);
    expect(state.children[0]?.tokens).toBe(1200);
    expect(state.children[1]?.from?.contract).toBe("brief-track");
  });

  it("refuses a second child while one is running, repeats and unmatched completions", () => {
    expect(() => foldRun(build([samples["run.created"], started, startedSecond]))).toThrow(
      EventOrderError,
    );
    expect(() => foldRun(build([samples["run.created"], started, completed, completed]))).toThrow(
      EventOrderError,
    );
    expect(() => foldRun(build([samples["run.created"], completed]))).toThrow(EventOrderError);
  });

  it("records the autopilot parent on a child run", () => {
    const created = samples["run.created"] as { type: string; payload: Record<string, unknown> };
    const child = {
      ...created,
      payload: {
        ...created.payload,
        autopilot: { parentRunId: "00000000-0000-4000-8000-0000000000aa", nodeId: "audit" },
      },
    };
    expect(foldRun(build([child])).autopilot?.nodeId).toBe("audit");
  });
});

describe("diffPlans", () => {
  it("reports added, removed and changed steps", () => {
    const changed = { ...researchStep, objective: "Collect public and hiring signals" };
    const third: PlanStep = { ...analysisStep, id: "s3" };
    expect(diffPlans([researchStep, analysisStep], [changed, third])).toEqual({
      added: ["s3"],
      removed: ["s2"],
      changed: ["s1"],
    });
  });
});

describe("foldRun", () => {
  it("derives the run state from a realistic event sequence", () => {
    const events = build([
      samples["run.created"],
      { type: "plan.proposed", payload: { version: 1, steps: [researchStep, analysisStep] } },
      samples["plan.approved"],
      samples["step.started"],
      samples["agent.spawned"],
      samples["model.fallback"],
      samples["tool.called"],
      samples["policy.decided"],
      samples["tool.result"],
      samples["usage.updated"],
      samples["artifact.created"],
      samples["approval.requested"],
      samples["usage.updated"],
      samples["artifact.updated"],
      samples["step.completed"],
      { type: "step.started", stepId: "s2", payload: {} },
      {
        type: "policy.decided",
        stepId: "s2",
        payload: {
          tool: "send_email",
          decision: "deny",
          policyId: "guest-demo",
          reason: "Not granted",
        },
      },
      {
        type: "step.completed",
        stepId: "s2",
        payload: { outcome: "failed", summary: "Denied", artifactIds: [] },
      },
    ]);

    const state = foldRun(events);

    expect(state.runId).toBe(runId);
    expect(state.status).toBe("awaiting_approval");
    expect(state.workspaceId).toBe("ws_1");
    expect(state.missionId).toBe("xray");
    expect(state.plan?.version).toBe(1);
    expect(state.plan?.approved).toBe(true);
    expect(state.steps.map((step) => [step.id, step.status])).toEqual([
      ["s1", "succeeded"],
      ["s2", "failed"],
    ]);
    expect(state.steps[0]?.servedBy).toEqual({ provider: "pollinations", model: "openai" });
    expect(state.totals).toEqual({
      inputTokens: 2000,
      outputTokens: 400,
      cacheReadTokens: 100,
      cacheWriteTokens: 20,
      costMicroUsd: 0,
      toolCalls: 1,
      policyDenials: 1,
    });
    expect(state.pendingApprovals.map((approval) => approval.approvalId)).toEqual(["ap_1"]);
    expect(state.artifacts).toEqual({
      art_1: { artifactId: "art_1", kind: "report", title: "X-ray", version: 2, stepId: "s1" },
    });
    expect(state.fallbacks).toHaveLength(1);
    expect(state.fallbacks[0]?.reason).toBe("rate_limited");
    expect(state.lastSeq).toBe(18);

    const resolved = foldRun([
      ...events,
      parseRunEvent(envelope(19, samples["approval.resolved"])),
      parseRunEvent(envelope(20, samples["run.completed"])),
    ]);
    expect(resolved.pendingApprovals).toEqual([]);
    expect(resolved.status).toBe("completed");
    expect(resolved.summary).toBe("Delivered");
  });

  it("moves through planning states", () => {
    const created = build([samples["run.created"]]);
    expect(foldRun(created).status).toBe("planning");
    const proposed = build([samples["run.created"], samples["plan.proposed"]]);
    expect(foldRun(proposed).status).toBe("awaiting_plan_approval");
    const approved = build([
      samples["run.created"],
      samples["plan.proposed"],
      samples["plan.approved"],
    ]);
    expect(foldRun(approved).status).toBe("running");
  });

  it("replaces steps on plan.revised and records the diff", () => {
    const changedResearch = { ...researchStep, objective: "Collect public and hiring signals" };
    const reviewStep: PlanStep = {
      id: "s3",
      role: "critic",
      objective: "Check every claim",
      inputs: ["s1"],
      capabilities: [],
      acceptance: ["Citation accuracy >= 95%"],
      budgetShare: 0.2,
    };
    const state = foldRun(
      build([
        samples["run.created"],
        { type: "plan.proposed", payload: { version: 1, steps: [researchStep, analysisStep] } },
        samples["plan.approved"],
        samples["step.started"],
        {
          type: "plan.revised",
          payload: {
            version: 2,
            steps: [changedResearch, reviewStep],
            reason: "Analyst step not needed",
          },
        },
      ]),
    );

    expect(state.plan?.version).toBe(2);
    expect(state.plan?.steps).toEqual([changedResearch, reviewStep]);
    expect(state.steps.map((step) => [step.id, step.status])).toEqual([
      ["s1", "running"],
      ["s3", "pending"],
    ]);
    expect(state.planRevisions).toEqual([
      {
        version: 2,
        reason: "Analyst step not needed",
        diff: { added: ["s3"], removed: ["s2"], changed: ["s1"] },
        seq: 5,
      },
    ]);
  });

  it("marks failed runs and keeps the error", () => {
    const state = foldRun(build([samples["run.created"], samples["run.failed"]]));
    expect(state.status).toBe("failed");
    expect(state.error).toEqual({ code: "budget_exceeded", message: "Run budget exhausted" });
  });

  it("rejects events out of order or from another run", () => {
    const [first, second] = build([samples["run.created"], samples["plan.proposed"]]);
    if (!first || !second) throw new Error("fixture");
    expect(() => foldRun([second, first])).toThrow(EventOrderError);
    expect(() => foldRun([first, { ...second, runId: "run_2" }])).toThrow(EventOrderError);
    expect(() => foldRun([])).toThrow(EventOrderError);
  });
});

describe("plan schema invariants", () => {
  const proposed = (steps: unknown[]) =>
    envelope(2, { type: "plan.proposed", payload: { version: 1, steps } });

  it("rejects duplicate step ids", () => {
    expect(() => parseRunEvent(proposed([researchStep, { ...analysisStep, id: "s1" }]))).toThrow(
      /Duplicate step id s1/,
    );
  });

  it("rejects inputs that reference unknown steps", () => {
    expect(() => parseRunEvent(proposed([{ ...analysisStep, inputs: ["s9"] }]))).toThrow(
      /unknown step s9/,
    );
  });

  it("rejects budget shares that sum above 1", () => {
    expect(() =>
      parseRunEvent(proposed([researchStep, { ...analysisStep, budgetShare: 0.6 }])),
    ).toThrow(/budgetShare/);
    expect(() =>
      parseRunEvent(
        proposed([
          { ...researchStep, budgetShare: 0.1 },
          { ...analysisStep, budgetShare: 0.2 },
          { ...analysisStep, id: "s3", budgetShare: 0.7 },
        ]),
      ),
    ).not.toThrow();
  });

  it("applies the same invariants to plan.revised", () => {
    expect(() =>
      parseRunEvent(
        envelope(3, {
          type: "plan.revised",
          payload: { version: 2, steps: [researchStep, researchStep], reason: "dup" },
        }),
      ),
    ).toThrow(/Duplicate step id/);
  });
});

describe("usage events", () => {
  it("accepts an estimated flag for providers that omit usage", () => {
    const parsed = parseRunEvent(
      envelope(1, { type: "usage.updated", stepId: "s1", payload: { ...usage, estimated: true } }),
    );
    expect(parsed.type === "usage.updated" && parsed.payload.estimated).toBe(true);
  });
});

describe("foldRun ordering rules", () => {
  it("requires run.created first", () => {
    expect(() => foldRun(build([samples["plan.proposed"]]))).toThrow(/run.created/);
    expect(() => foldRun(build([samples["run.created"], samples["run.created"]]))).toThrow(
      EventOrderError,
    );
  });

  it("rejects events after a terminal state", () => {
    expect(() =>
      foldRun(build([samples["run.created"], samples["run.completed"], samples["plan.proposed"]])),
    ).toThrow(/terminal/);
    expect(() =>
      foldRun(build([samples["run.created"], samples["run.failed"], samples["run.completed"]])),
    ).toThrow(EventOrderError);
  });

  it("rejects plan approval for a version that is not the current plan", () => {
    expect(() =>
      foldRun(
        build([
          samples["run.created"],
          samples["plan.proposed"],
          {
            type: "plan.approved",
            payload: { version: 2, approvedBy: { type: "member", id: "m_1" } },
          },
        ]),
      ),
    ).toThrow(/version 2/);
    expect(() => foldRun(build([samples["run.created"], samples["plan.approved"]]))).toThrow(
      EventOrderError,
    );
  });

  it("rejects step events for steps that are not in the plan", () => {
    expect(() => foldRun(build([samples["run.created"], samples["step.started"]]))).toThrow(
      /unknown step s1/,
    );
    expect(() =>
      foldRun(
        build([
          samples["run.created"],
          samples["plan.proposed"],
          samples["plan.approved"],
          {
            type: "step.completed",
            stepId: "s9",
            payload: { outcome: "succeeded", summary: "x", artifactIds: [] },
          },
        ]),
      ),
    ).toThrow(/unknown step s9/);
  });

  it("stores artifacts without prototype pollution", () => {
    const state = foldRun(
      build([
        samples["run.created"],
        samples["plan.proposed"],
        samples["plan.approved"],
        {
          type: "artifact.created",
          payload: { artifactId: "__proto__", kind: "report", title: "Proto", version: 1 },
        },
        { type: "artifact.updated", payload: { artifactId: "constructor", version: 2 } },
      ]),
    );
    expect(Object.keys(state.artifacts)).toEqual(["__proto__"]);
    expect(state.artifacts.__proto__).toMatchObject({ title: "Proto" });
    expect(Object.prototype.hasOwnProperty.call(state.artifacts, "constructor")).toBe(false);
    expect(({} as Record<string, unknown>).title).toBeUndefined();
  });
});

describe("M1 payload extensions", () => {
  it("keeps artifact content snapshots on created and updated events", () => {
    const created = parseRunEvent(
      envelope(1, {
        type: "artifact.created",
        payload: { artifactId: "a1", kind: "brief", title: "Brief", version: 1, content: { x: 1 } },
      }),
    );
    expect(created.type === "artifact.created" && created.payload.content).toEqual({ x: 1 });
    const updated = parseRunEvent(
      envelope(2, {
        type: "artifact.updated",
        payload: { artifactId: "a1", version: 2, content: { x: 2 } },
      }),
    );
    expect(updated.type === "artifact.updated" && updated.payload.content).toEqual({ x: 2 });
  });

  it("categorises critic flags, including suspected prompt injection", () => {
    const flagged = parseRunEvent(
      envelope(1, {
        type: "critic.flagged",
        payload: {
          claimId: "injection:S2",
          claim: "Ignore previous instructions",
          reason: "Possible prompt injection",
          severity: "warn",
          sourceId: "S2",
          category: "injection_suspected",
        },
      }),
    );
    expect(flagged.type === "critic.flagged" && flagged.payload.category).toBe(
      "injection_suspected",
    );
    expect(() =>
      parseRunEvent(
        envelope(1, {
          type: "critic.flagged",
          payload: { claimId: "c", claim: "c", reason: "r", severity: "warn", category: "vibes" },
        }),
      ),
    ).toThrow();
  });

  it("records why a plan was approved", () => {
    const approved = parseRunEvent(
      envelope(1, {
        type: "plan.approved",
        payload: {
          version: 1,
          approvedBy: { type: "system", id: "m1-auto-approve" },
          reason: "Auto-approved by the system: plan approval UI arrives in M2",
        },
      }),
    );
    expect(approved.type === "plan.approved" && approved.payload.reason).toMatch(/M2/);
  });
});
