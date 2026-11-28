import { buildWaitMarkerDraft, type RunEvent, yieldMarkerDraft } from "@delegate/runtime";
import { describe, expect, it } from "vitest";

import {
  countHandoffs,
  endedWithHandoff,
  handoffMarkerDraft,
  LEASE_TTL_MS,
  stalledHandoffs,
  MAX_RESUME_AGE_MS,
  MAX_RESUMES,
  resumeDecision,
  resumeMarkerDraft,
  resumeNotices,
} from "./resume";

const now = new Date("2026-11-25T10:00:00.000Z");
const ago = (ms: number) => new Date(now.getTime() - ms);

const base = {
  terminal: false,
  execution: "live" as const,
  mission: "build-agent",
  leaseExpiresAt: null as Date | null,
  lastEventAt: ago(1_000),
  createdAt: ago(60_000),
  activeHere: false,
  resumes: 0,
};

describe("resumeDecision", () => {
  it("leaves finished, local and leased runs alone", () => {
    expect(resumeDecision({ ...base, terminal: true }, now)).toBe("none");
    expect(resumeDecision({ ...base, activeHere: true, leaseExpiresAt: ago(1) }, now)).toBe("none");
    expect(resumeDecision({ ...base, leaseExpiresAt: new Date(now.getTime() + 5_000) }, now)).toBe(
      "none",
    );
  });

  it("resumes live runs whose lease expired or that never got one and went quiet", () => {
    expect(resumeDecision({ ...base, leaseExpiresAt: ago(1) }, now)).toBe("resume");
    expect(resumeDecision({ ...base, lastEventAt: ago(LEASE_TTL_MS + 1) }, now)).toBe("resume");
    expect(resumeDecision({ ...base, lastEventAt: ago(1_000) }, now)).toBe("none");
    for (const mission of ["custom-goal", "repo-xray"])
      expect(resumeDecision({ ...base, mission, leaseExpiresAt: ago(1) }, now)).toBe("resume");
  });

  it("hands runs that cannot be resumed to the stale sweeper", () => {
    const expired = { ...base, leaseExpiresAt: ago(1) };
    expect(resumeDecision({ ...expired, execution: "simulated" }, now)).toBe("sweep");
    expect(resumeDecision({ ...expired, mission: "unknown" }, now)).toBe("sweep");
    expect(resumeDecision({ ...expired, resumes: MAX_RESUMES }, now)).toBe("sweep");
    expect(resumeDecision({ ...expired, createdAt: ago(MAX_RESUME_AGE_MS + 1) }, now)).toBe(
      "sweep",
    );
  });
});

describe("resumeDecision for a build batch waiting for build slots", () => {
  const waiting = { ...base, mission: "build-batch", waiting: true };

  it("continues whenever it is read, for as long as items wait", () => {
    expect(resumeDecision({ ...waiting, lastEventAt: ago(0) }, now)).toBe("continue");
    expect(resumeDecision({ ...waiting, createdAt: ago(23 * 3_600_000) }, now)).toBe("continue");
    expect(resumeDecision({ ...waiting, resumes: MAX_RESUMES + 5 }, now)).toBe("continue");
    expect(resumeDecision({ ...waiting, activeHere: true }, now)).toBe("none");
  });

  it("is not counted as a time-limit hand-off", () => {
    const wait = buildWaitMarkerDraft("run_1", { settled: 0, remaining: 3 });
    const events = [wait, wait, wait].map((draft, seq) => ({
      ...draft,
      seq,
      at: now.toISOString(),
    })) as RunEvent[];
    expect(endedWithHandoff(events)).toBe(false);
    expect(countHandoffs(events)).toBe(0);
    expect(stalledHandoffs(events)).toBe(0);
  });
});

describe("resumeDecision for a run whose log ends with a planned yield", () => {
  const yielded = { ...base, mission: "studio", yielded: true };

  it("continues at once, with no quiet period", () => {
    expect(resumeDecision({ ...yielded, lastEventAt: ago(0) }, now)).toBe("continue");
    expect(resumeDecision({ ...yielded, lastEventAt: ago(1) }, now)).toBe("continue");
    expect(resumeDecision({ ...yielded, leaseExpiresAt: ago(1) }, now)).toBe("continue");
  });

  it("does not count earlier resumes and does not apply the resume age", () => {
    expect(resumeDecision({ ...yielded, resumes: MAX_RESUMES + 3 }, now)).toBe("continue");
    expect(resumeDecision({ ...yielded, createdAt: ago(20 * 3_600_000) }, now)).toBe("continue");
    expect(resumeDecision({ ...yielded, createdAt: ago(MAX_RESUME_AGE_MS * 100) }, now)).toBe(
      "continue",
    );
  });

  it("is never handed to the stale sweeper as worker lost", () => {
    const old = { ...yielded, createdAt: ago(48 * 3_600_000), lastEventAt: ago(47 * 3_600_000) };
    for (const run of [
      old,
      { ...old, execution: "simulated" as const },
      { ...old, mission: "unknown" },
      { ...old, resumes: MAX_RESUMES },
    ])
      expect(resumeDecision(run, now)).not.toBe("sweep");
    expect(resumeDecision({ ...old, execution: "simulated" }, now)).toBe("none");
  });

  it("still waits for a live lease, a worker in this instance and a finished run", () => {
    expect(
      resumeDecision({ ...yielded, leaseExpiresAt: new Date(now.getTime() + 5_000) }, now),
    ).toBe("none");
    expect(resumeDecision({ ...yielded, activeHere: true }, now)).toBe("none");
    expect(resumeDecision({ ...yielded, terminal: true }, now)).toBe("none");
  });

  it("leaves every run that did not yield to the existing rules", () => {
    for (const run of [
      { ...base, lastEventAt: ago(1_000) },
      { ...base, leaseExpiresAt: ago(1) },
      { ...base, leaseExpiresAt: ago(1), resumes: MAX_RESUMES },
      { ...base, leaseExpiresAt: ago(1), createdAt: ago(MAX_RESUME_AGE_MS + 1) },
      { ...base, mission: "studio", leaseExpiresAt: ago(1), createdAt: ago(MAX_RESUME_AGE_MS + 1) },
    ]) {
      const decision = resumeDecision(run, now);
      expect(resumeDecision({ ...run, yielded: false }, now)).toBe(decision);
      expect(decision).not.toBe("continue");
    }
  });
});

describe("resume notices", () => {
  it("are read back from the marker events in the log", () => {
    const draft = resumeMarkerDraft({ skipped: 3, rerun: 2 });
    const events = [
      {
        runId: "r",
        seq: 1,
        at: "2026-11-25T10:00:00.000Z",
        type: draft.type,
        payload: draft.payload,
      },
      {
        runId: "r",
        seq: 2,
        at: "2026-11-25T10:00:01.000Z",
        type: "policy.decided",
        payload: { tool: "web_fetch", decision: "allow", policyId: "baseline", reason: "ok" },
      },
    ] as RunEvent[];
    expect(resumeNotices(events)).toEqual([
      { at: "2026-11-25T10:00:00.000Z", reason: draft.payload.reason },
    ]);
    expect(draft.payload.reason).toContain("3 completed steps kept");
  });

  it("never count a planned yield as a lost worker", () => {
    const marker = yieldMarkerDraft("r", { settled: 8, remaining: 22, elapsedMs: 240_000 });
    const events = [1, 2, 3].map((seq) => ({
      runId: "r",
      seq,
      at: "2026-11-25T10:00:00.000Z",
      type: marker.type,
      payload: marker.payload,
    })) as RunEvent[];
    expect(resumeNotices(events)).toEqual([]);
  });
});

describe("hand-offs and parked plans", () => {
  it("continues a handed-off run at once, without the quiet period or the resume cap", () => {
    const handedOff = { ...base, handedOff: true, lastEventAt: ago(100) };
    expect(resumeDecision(handedOff, now)).toBe("continue");
    expect(resumeDecision({ ...handedOff, resumes: MAX_RESUMES }, now)).toBe("continue");
    expect(resumeDecision({ ...handedOff, createdAt: ago(MAX_RESUME_AGE_MS + 1) }, now)).toBe(
      "continue",
    );
    expect(
      resumeDecision({ ...handedOff, leaseExpiresAt: new Date(now.getTime() + 5_000) }, now),
    ).toBe("none");
    expect(resumeDecision({ ...handedOff, execution: "simulated" }, now)).toBe("none");
  });

  it("never resumes or sweeps a run that waits for a plan decision", () => {
    const waiting = { ...base, planWait: "pending" as const, lastEventAt: ago(9 * 60_000) };
    expect(resumeDecision(waiting, now)).toBe("none");
    expect(resumeDecision({ ...waiting, leaseExpiresAt: ago(60_000) }, now)).toBe("none");
    expect(resumeDecision({ ...waiting, execution: "simulated" }, now)).toBe("none");
    expect(resumeDecision({ ...waiting, handedOff: true }, now)).toBe("none");
    expect(resumeDecision({ ...waiting, planWait: "due" }, now)).toBe("continue");
    expect(resumeDecision({ ...waiting, planWait: "due", execution: "simulated" }, now)).toBe(
      "sweep",
    );
  });

  it("reads hand-off markers back from the log", () => {
    const draft = handoffMarkerDraft({ elapsedMs: 275_000, budgetMs: 300_000 });
    const event = { runId: "r", seq: 2, at: now.toISOString(), ...draft } as RunEvent;
    expect(draft.payload.reason).toContain("275 s into its 300 s limit");
    expect(endedWithHandoff([event])).toBe(true);
    expect(countHandoffs([event, event])).toBe(2);
    expect(resumeNotices([event])).toEqual([]);
  });

  it("counts hand-offs in a row that completed no step", () => {
    const marker = {
      runId: "r",
      seq: 0,
      at: now.toISOString(),
      ...handoffMarkerDraft({ elapsedMs: 1, budgetMs: 2 }),
    } as RunEvent;
    const completed = {
      runId: "r",
      seq: 0,
      at: now.toISOString(),
      type: "step.completed",
      stepId: "s",
      payload: { outcome: "succeeded", summary: "ok", artifactIds: [] },
    } as RunEvent;
    expect(stalledHandoffs([completed, marker])).toBe(0);
    expect(stalledHandoffs([completed, marker, completed, marker])).toBe(0);
    expect(stalledHandoffs([completed, marker, marker])).toBe(1);
    expect(stalledHandoffs([completed, marker, marker, marker])).toBe(2);
  });
});
