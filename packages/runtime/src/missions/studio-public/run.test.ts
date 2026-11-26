import { studioPublicPolicy } from "@delegate/policy";
import {
  PUBLIC_LINK_LIMITS,
  STUDIO_PUBLIC_COPY,
  STUDIO_PUBLIC_POLICY_ID,
  type PublicLinkStore,
  type QuotaStore,
} from "@delegate/studio";
import { describe, expect, it } from "vitest";

import { type RunEvent, type RunEventDraft } from "../../events";
import { runMission } from "../../server";
import { scriptedProvider, testRun } from "../../testing/fakes";
import {
  publicApprovalId,
  runStudioPublic,
  STUDIO_PUBLIC_APPROVAL_TTL_MS,
  STUDIO_PUBLIC_FAILURES,
  STUDIO_PUBLIC_NOT_AVAILABLE,
} from "./run";
import {
  PUBLIC_TEST_ORIGIN,
  publicMissionFixture,
  withFormLabel,
  withHeadline,
  type PublicMissionFixture,
} from "./testing/fixtures";

const RUN_ID = "55555555-5555-4555-8555-000000000999";
const START = Date.parse("2026-11-24T10:00:00Z");

function stored(events: readonly RunEventDraft[], at: number): RunEvent[] {
  return events.map((event, index) => ({
    ...event,
    seq: index + 1,
    at: new Date(at).toISOString(),
  }));
}

async function invoke(
  fixture: PublicMissionFixture,
  options: { prior?: RunEvent[]; clock?: number } = {},
) {
  const run = testRun({
    provider: scriptedProvider("none", []),
    policies: [studioPublicPolicy],
    clock: () => options.clock ?? START,
  });
  const outcome = await runStudioPublic({
    ctx: { ...run.ctx, runId: RUN_ID },
    input: { projectId: fixture.projectId, versionId: fixture.versionId },
    deps: fixture.deps,
    ...(options.prior === undefined ? {} : { priorEvents: options.prior }),
  });
  return { outcome, events: run.events };
}

const types = (events: readonly RunEventDraft[]) => events.map((event) => event.type);

function failure(events: readonly RunEventDraft[]) {
  const failed = events.find((event) => event.type === "run.failed");
  return failed?.type === "run.failed" ? failed.payload.error : undefined;
}

describe("studio-public mission", () => {
  it("fails honestly without dependencies or a separate origin", async () => {
    const events: RunEventDraft[] = [];
    const result = await runMission({
      runId: "run_1",
      missionId: "studio-public",
      input: {
        projectId: "00000000-0000-4000-8000-000000000001",
        versionId: "00000000-0000-4000-8000-000000000002",
      },
      context: { audience: "public-demo", classification: "public" },
      env: {},
      emit: (event) => {
        events.push(event);
        return Promise.resolve();
      },
    });
    expect(result.status).toBe("failed");
    expect(failure(events)).toMatchObject({ code: STUDIO_PUBLIC_NOT_AVAILABLE.code });
    const off = await invoke(await publicMissionFixture({ originEnabled: false }));
    expect(failure(off.events)).toEqual(STUDIO_PUBLIC_FAILURES.originUnset);
  });

  it("scans, asks for approval of the exact bytes, yields, then publishes a 72-hour link", async () => {
    const fixture = await publicMissionFixture();
    const first = await invoke(fixture);
    expect(first.outcome).toBe("yielded");
    expect(types(first.events)).toEqual([
      "plan.proposed",
      "plan.approved",
      "step.started",
      "studio.public.scanned",
      "step.completed",
      "step.started",
      "policy.decided",
      "approval.requested",
    ]);
    const scanned = first.events.find((event) => event.type === "studio.public.scanned");
    if (scanned?.type !== "studio.public.scanned") throw new Error("no scan");
    expect(scanned.payload.verdict).toBe("publish");
    const policy = first.events.find((event) => event.type === "policy.decided");
    expect(policy).toMatchObject({ payload: { decision: "require_approval" } });
    const request = first.events.find((event) => event.type === "approval.requested");
    expect(request).toMatchObject({
      payload: { policyId: STUDIO_PUBLIC_POLICY_ID, reason: STUDIO_PUBLIC_COPY.consent },
    });
    if (request?.type !== "approval.requested") throw new Error("no request");
    expect(request.payload.summary).toContain(STUDIO_PUBLIC_COPY.banner);
    expect(request.payload.summary).toContain(PUBLIC_TEST_ORIGIN);
    expect(request.payload.summary).toContain("72 hours");
    expect(fixture.desk.opened).toEqual([
      expect.objectContaining({
        approvalId: publicApprovalId(scanned.payload.outputHash),
        outputHash: scanned.payload.outputHash,
        specHash: scanned.payload.specHash,
        banner: STUDIO_PUBLIC_COPY.banner,
        hours: PUBLIC_LINK_LIMITS.guestHours,
      }),
    ]);
    expect(fixture.links.all()).toEqual([]);

    const prior = stored(first.events, START);
    const waiting = await invoke(fixture, { prior, clock: START + 60_000 });
    expect(waiting.outcome).toBe("yielded");
    expect(waiting.events).toEqual([]);

    fixture.desk.decide(publicApprovalId(scanned.payload.outputHash), {
      decision: "approved",
      decidedBy: { type: "guest", id: "guest-1" },
    });
    const second = await invoke(fixture, { prior, clock: START + 120_000 });
    expect(second.outcome).toBe("completed");
    expect(types(second.events)).toEqual([
      "approval.resolved",
      "step.completed",
      "step.started",
      "studio.public.published",
      "artifact.created",
      "step.completed",
      "run.completed",
    ]);
    const [link] = fixture.links.all();
    expect(link).toMatchObject({ status: "live", outputHash: scanned.payload.outputHash });
    if (link === undefined) throw new Error("no link");
    expect(Date.parse(link.expiresAt) - Date.parse(link.createdAt)).toBe(72 * 3_600_000);
    const artifact = second.events.find((event) => event.type === "artifact.created");
    expect(artifact).toMatchObject({
      payload: { content: { url: `${PUBLIC_TEST_ORIGIN}/p/${link.slug}` } },
    });

    const again = await invoke(fixture, {
      prior: stored([...first.events, ...second.events], START),
    });
    expect(again.outcome).toBe("completed");
    expect(fixture.links.all()).toHaveLength(1);
  });

  it("stops a blocking finding before any approval request", async () => {
    const fixture = await publicMissionFixture({ edit: withFormLabel("Password") });
    const { outcome, events } = await invoke(fixture);
    expect(outcome).toBe("failed");
    expect(failure(events)).toEqual(STUDIO_PUBLIC_FAILURES.blocked);
    expect(types(events)).not.toContain("approval.requested");
    expect(fixture.desk.opened).toEqual([]);
    const artifact = events.find((event) => event.type === "artifact.created");
    expect(artifact).toMatchObject({
      payload: { content: { link: null, scan: { verdict: "blocked" } } },
    });
  });

  it("keeps a page with only private-only findings private, with its copy", async () => {
    const fixture = await publicMissionFixture({
      edit: withHeadline(`Walks${String.fromCodePoint(0x200b)}for dogs`),
    });
    const { outcome, events } = await invoke(fixture);
    expect(outcome).toBe("failed");
    expect(failure(events)).toEqual(STUDIO_PUBLIC_FAILURES.privateOnly);
    expect(types(events)).not.toContain("approval.requested");
  });

  it("refuses a version that is not a kit version with the kit-only copy", async () => {
    const fixture = await publicMissionFixture();
    const run = testRun({ provider: scriptedProvider("none", []), policies: [studioPublicPolicy] });
    const outcome = await runStudioPublic({
      ctx: run.ctx,
      input: { projectId: fixture.projectId, versionId: "99999999-9999-4999-8999-999999999999" },
      deps: fixture.deps,
    });
    expect(outcome).toBe("failed");
    expect(failure(run.events)).toEqual(STUDIO_PUBLIC_FAILURES.kitOnly);
    expect(failure(run.events)?.message).toBe(STUDIO_PUBLIC_COPY.kitOnly);
  });

  it("publishes nothing when the author declines or the request expires", async () => {
    const declined = await publicMissionFixture();
    const first = await invoke(declined);
    const id = declined.desk.opened[0]?.approvalId ?? "";
    declined.desk.decide(id, { decision: "rejected", decidedBy: { type: "guest", id: "g" } });
    const second = await invoke(declined, { prior: stored(first.events, START) });
    expect(second.outcome).toBe("completed");
    expect(declined.links.all()).toEqual([]);

    const stale = await publicMissionFixture();
    const opened = await invoke(stale);
    const late = await invoke(stale, {
      prior: stored(opened.events, START),
      clock: START + STUDIO_PUBLIC_APPROVAL_TTL_MS + 1,
    });
    expect(late.outcome).toBe("failed");
    expect(failure(late.events)).toEqual(STUDIO_PUBLIC_FAILURES.approvalExpired);
    expect(stale.links.all()).toEqual([]);
  });

  async function approvedRun(fixture: PublicMissionFixture) {
    const first = await invoke(fixture);
    fixture.desk.decide(fixture.desk.opened[0]?.approvalId ?? "", {
      decision: "approved",
      decidedBy: { type: "guest", id: "g" },
    });
    return invoke(fixture, { prior: stored(first.events, START) });
  }

  it("refuses an approval that did not come from a person", async () => {
    const fixture = await publicMissionFixture();
    const first = await invoke(fixture);
    fixture.desk.decide(fixture.desk.opened[0]?.approvalId ?? "", {
      decision: "approved",
      decidedBy: { type: "agent", id: "model" },
    });
    const second = await invoke(fixture, { prior: stored(first.events, START) });
    expect(second.outcome).toBe("failed");
    expect(failure(second.events)).toEqual(STUDIO_PUBLIC_FAILURES.notHuman);
    expect(fixture.links.all()).toEqual([]);
  });

  it("waits for a known visitor address before publishing", async () => {
    const fixture = await publicMissionFixture({ address: "unknown" });
    const result = await approvedRun(fixture);
    expect(result.outcome).toBe("yielded");
    expect(fixture.links.all()).toEqual([]);
  });

  it("takes the guest, address and global daily quotas all or none", async () => {
    const taken: string[][] = [];
    const quotas: QuotaStore = {
      take: () => Promise.reject(new Error("unused")),
      takeAll: (takes) => {
        taken.push(takes.map((entry) => `${entry.scope}:${entry.subject}:${String(entry.limit)}`));
        return Promise.resolve({
          allowed: false,
          refused: {
            allowed: false,
            scope: "public.publish.ip.day",
            used: 4,
            limit: 4,
            resetsAt: new Date(START + 86_400_000).toISOString(),
          },
          decisions: [],
        });
      },
      storageBytes: () => Promise.resolve(0),
    };
    const fixture = await publicMissionFixture({ quotas });
    const result = await approvedRun(fixture);
    expect(result.outcome).toBe("failed");
    expect(failure(result.events)).toEqual(STUDIO_PUBLIC_FAILURES.quota);
    expect(taken).toEqual([
      [
        "public.publish.guest.day:00000000-0000-4000-8000-0000000000aa:3",
        "public.publish.ip.day:203.0.113.5:4",
        "public.publish.global.day:global:150",
      ],
    ]);
    expect(fixture.links.all()).toEqual([]);
  });

  it("explains every store refusal in plain words", async () => {
    for (const refusal of [
      "suspended_project",
      "guest_live_limit",
      "address_live_limit",
      "global_live_limit",
      "not_kit_version",
      "not_approved",
    ] as const) {
      const links: PublicLinkStore = {
        publish: () => Promise.resolve({ ok: false, refusal }),
        resolve: () => Promise.resolve(null),
        report: () => Promise.resolve({ recorded: false, suspended: false }),
        remove: () => Promise.resolve(false),
      };
      const result = await approvedRun(await publicMissionFixture({ links }));
      expect(result.outcome).toBe("failed");
      const error = failure(result.events);
      expect(error?.message.length).toBeGreaterThan(30);
      if (refusal === "suspended_project")
        expect(error?.message).toContain(STUDIO_PUBLIC_COPY.suspended);
    }
  });

  it("goes through the mission registry with the studio-public policy", async () => {
    const fixture = await publicMissionFixture();
    const events: RunEventDraft[] = [];
    const result = await runMission({
      runId: RUN_ID,
      missionId: "studio-public",
      input: { projectId: fixture.projectId, versionId: fixture.versionId },
      context: { audience: "public-demo", classification: "public" },
      env: {},
      studioPublic: fixture.deps,
      emit: (event) => {
        events.push(event);
        return Promise.resolve();
      },
    });
    expect(result.status).toBe("yielded");
    expect(events.find((event) => event.type === "policy.decided")).toMatchObject({
      payload: { decision: "require_approval" },
    });
  });
});
