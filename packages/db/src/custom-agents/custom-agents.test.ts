import { AgentSpecSchema, type AgentSpec } from "@delegate/runtime";
import { agentSpecHash } from "@delegate/runtime/server";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { createGuestWorkspace, withTenant } from "../client";
import { seedMember, seedUser, seedWorkspaceContent } from "../testing/fixtures";
import {
  asAppLogin,
  createTestDb,
  expectDatabaseError,
  rowsOf,
  type TestDb,
} from "../testing/pglite";
import {
  AGENT_WEBHOOK_TOKEN_PREFIX,
  AgentLimitError,
  AgentNotFoundError,
  AgentSlugTakenError,
  AgentVersionConflictError,
  archiveCustomAgent,
  claimScheduledAgent,
  createCustomAgent,
  dueScheduledAgents,
  getCustomAgent,
  listCustomAgents,
  MAX_ACTIVE_CUSTOM_AGENTS,
  recallAgentMemories,
  rememberAgentFacts,
  resolveAgentWebhookToken,
  rotateAgentWebhookToken,
  updateCustomAgent,
  type AgentTenant,
} from "./index";

let harness: Awaited<ReturnType<typeof createTestDb>>;
let db: TestDb;
let a: AgentTenant;
let b: AgentTenant;
let viewerA: AgentTenant;

function spec(slug: string, overrides: Partial<AgentSpec> = {}): AgentSpec {
  return AgentSpecSchema.parse({
    name: `Agent ${slug}`,
    slug,
    instructions: "Answer from the knowledge only.",
    roles: { main: "worker" },
    tools: [],
    knowledge: [],
    triggers: [],
    evals: [],
    approvals: { sideEffects: "ask" },
    ...overrides,
  });
}

const asApp = <T>(fn: () => Promise<T>) => asAppLogin(db, fn);

beforeAll(async () => {
  harness = await createTestDb();
  db = harness.db;
  const ownerA = await seedUser(db, "agent-owner-a");
  const viewer = await seedUser(db, "agent-viewer-a");
  const ownerB = await seedUser(db, "agent-owner-b");
  const wsA = await seedWorkspaceContent(db, "agents-a", ownerA.id);
  const wsB = await seedWorkspaceContent(db, "agents-b", ownerB.id);
  await seedMember(db, wsA.workspace.id, ownerA.id, "owner");
  await seedMember(db, wsA.workspace.id, viewer.id, "viewer");
  await seedMember(db, wsB.workspace.id, ownerB.id, "owner");
  a = { userId: ownerA.id, workspaceId: wsA.workspace.id };
  b = { userId: ownerB.id, workspaceId: wsB.workspace.id };
  viewerA = { userId: viewer.id, workspaceId: wsA.workspace.id };
});

afterAll(async () => {
  await harness.client.close();
});

describe("custom agents", () => {
  it("stores and reads a spec", async () => {
    const saved = await asApp(() => createCustomAgent(db, a, spec("reader")));
    expect(saved).toMatchObject({
      workspaceId: a.workspaceId,
      slug: "reader",
      version: 1,
      status: "active",
      specHash: agentSpecHash(spec("reader")),
      createdBy: a.userId,
      webhookTokenPrefix: null,
      lastScheduledAt: null,
    });
    expect(saved.spec).toEqual(spec("reader"));
    expect(await asApp(() => getCustomAgent(db, a, saved.id))).toEqual(saved);
    expect(await asApp(() => getCustomAgent(db, a, "reader"))).toEqual(saved);
    expect((await asApp(() => listCustomAgents(db, a))).map((agent) => agent.slug)).toContain(
      "reader",
    );
  });

  it("refuses a second agent with the same slug in a workspace", async () => {
    await asApp(() => createCustomAgent(db, a, spec("twice")));
    await expect(asApp(() => createCustomAgent(db, a, spec("twice")))).rejects.toBeInstanceOf(
      AgentSlugTakenError,
    );
    const other = await asApp(() => createCustomAgent(db, b, spec("twice")));
    expect(other.workspaceId).toBe(b.workspaceId);
  });

  it("refuses a spec that does not parse", async () => {
    const broken: AgentSpec = { ...spec("broken"), slug: "Bad Slug" };
    await expect(asApp(() => createCustomAgent(db, a, broken))).rejects.toThrow();
  });

  it("another workspace cannot read it", async () => {
    const saved = await asApp(() => createCustomAgent(db, a, spec("private")));
    expect(await asApp(() => getCustomAgent(db, b, saved.id))).toBeNull();
    expect(await asApp(() => getCustomAgent(db, b, "private"))).toBeNull();
    expect(
      await asApp(() => getCustomAgent(db, { ...b, workspaceId: a.workspaceId }, saved.id)),
    ).toBeNull();
    const seenByB = await asApp(() =>
      withTenant(db, b.userId, (tx) =>
        rowsOf(z.object({ id: z.uuid() }), tx.execute(sql`select id from custom_agents`)),
      ),
    );
    expect(seenByB.map((row) => row.id)).not.toContain(saved.id);
    await expect(
      asApp(() => updateCustomAgent(db, b, saved.id, spec("private"), 1)),
    ).rejects.toBeInstanceOf(AgentNotFoundError);
    expect(await asApp(() => archiveCustomAgent(db, b, saved.id))).toBe(false);
  });

  it("lets a viewer read but not create an agent", async () => {
    await expectDatabaseError(
      asApp(() => createCustomAgent(db, viewerA, spec("viewer"))),
      /row-level security/,
    );
    expect((await asApp(() => listCustomAgents(db, viewerA))).length).toBeGreaterThan(0);
  });

  it("update with a stale version throws AgentVersionConflictError", async () => {
    const saved = await asApp(() => createCustomAgent(db, a, spec("versioned")));
    const next = spec("versioned", { instructions: "A second version." });
    const updated = await asApp(() => updateCustomAgent(db, a, saved.id, next, 1));
    expect(updated).toMatchObject({ version: 2, specHash: agentSpecHash(next) });
    expect(updated.spec.instructions).toBe("A second version.");
    const error: unknown = await asApp(() =>
      updateCustomAgent(db, a, saved.id, spec("versioned"), 1),
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AgentVersionConflictError);
    expect(error).toMatchObject({ currentVersion: 2 });
    expect((await asApp(() => getCustomAgent(db, a, saved.id)))?.version).toBe(2);
  });

  it("refuses to rename an agent onto a slug already taken", async () => {
    await asApp(() => createCustomAgent(db, a, spec("taken")));
    const saved = await asApp(() => createCustomAgent(db, a, spec("free")));
    await expect(
      asApp(() => updateCustomAgent(db, a, saved.id, spec("taken"), 1)),
    ).rejects.toBeInstanceOf(AgentSlugTakenError);
  });

  it("archives an agent, which then leaves the list and refuses updates", async () => {
    const saved = await asApp(() => createCustomAgent(db, a, spec("retired")));
    expect(await asApp(() => archiveCustomAgent(db, a, saved.id))).toBe(true);
    expect(await asApp(() => archiveCustomAgent(db, a, saved.id))).toBe(false);
    expect((await asApp(() => listCustomAgents(db, a))).map((agent) => agent.slug)).not.toContain(
      "retired",
    );
    expect((await asApp(() => getCustomAgent(db, a, saved.id)))?.status).toBe("archived");
    await expect(
      asApp(() => updateCustomAgent(db, a, saved.id, spec("retired"), 1)),
    ).rejects.toBeInstanceOf(AgentNotFoundError);
  });

  it("webhook token resolves only by prefix and hash, and the raw token is never stored", async () => {
    const saved = await asApp(() => createCustomAgent(db, a, spec("hooked")));
    const token = await asApp(() => rotateAgentWebhookToken(db, a, saved.id));
    expect(token.startsWith(AGENT_WEBHOOK_TOKEN_PREFIX)).toBe(true);
    expect(AGENT_WEBHOOK_TOKEN_PREFIX).toBe("dlgtr_");
    expect(await asApp(() => resolveAgentWebhookToken(db, token))).toEqual({
      agentId: saved.id,
      workspaceId: a.workspaceId,
      userId: a.userId,
    });
    const forged = `${token.slice(0, -4)}${token.endsWith("AAAA") ? "BBBB" : "AAAA"}`;
    expect(await asApp(() => resolveAgentWebhookToken(db, forged))).toBeNull();
    expect(await asApp(() => resolveAgentWebhookToken(db, `dlg_${token.slice(6)}`))).toBeNull();

    const rows = await db.execute(sql`select * from custom_agents where id = ${saved.id}`);
    const values = z
      .object({ rows: z.array(z.record(z.string(), z.unknown())) })
      .parse(rows)
      .rows.flatMap((row) => Object.values(row).map((value) => JSON.stringify(value)));
    expect(values.length).toBeGreaterThan(5);
    for (const value of values) expect(value).not.toContain(token);
    expect((await asApp(() => getCustomAgent(db, a, saved.id)))?.webhookTokenPrefix).toBe(
      token.slice(0, 14),
    );

    const rotated = await asApp(() => rotateAgentWebhookToken(db, a, saved.id));
    expect(rotated).not.toBe(token);
    expect(await asApp(() => resolveAgentWebhookToken(db, token))).toBeNull();
    expect((await asApp(() => resolveAgentWebhookToken(db, rotated)))?.agentId).toBe(saved.id);

    await asApp(() => archiveCustomAgent(db, a, saved.id));
    expect(await asApp(() => resolveAgentWebhookToken(db, rotated))).toBeNull();
  });

  it("another workspace cannot rotate an agent's token", async () => {
    const saved = await asApp(() => createCustomAgent(db, a, spec("rotate-guard")));
    await expect(asApp(() => rotateAgentWebhookToken(db, b, saved.id))).rejects.toBeInstanceOf(
      AgentNotFoundError,
    );
  });

  it("dueScheduledAgents returns an agent whose time passed today and was not run today", async () => {
    const morning = await asApp(() =>
      createCustomAgent(
        db,
        a,
        spec("morning", {
          triggers: [{ kind: "schedule", time: "08:00", timezone: "Europe/Paris" }],
        }),
      ),
    );
    const evening = await asApp(() =>
      createCustomAgent(
        db,
        b,
        spec("evening", { triggers: [{ kind: "schedule", time: "21:30", timezone: "UTC" }] }),
      ),
    );
    await asApp(() => createCustomAgent(db, a, spec("manual", { triggers: [{ kind: "manual" }] })));

    const at = new Date("2099-01-15T09:15:00.000Z");
    const due = await asApp(() => dueScheduledAgents(db, at));
    const byId = new Map(due.map((entry) => [entry.agentId, entry]));
    expect([...byId.keys()].sort()).toEqual([morning.id, evening.id].sort());
    expect(byId.get(morning.id)).toEqual({
      agentId: morning.id,
      workspaceId: a.workspaceId,
      createdBy: a.userId,
      fireAt: new Date("2099-01-15T07:00:00.000Z"),
    });
    expect(byId.get(evening.id)?.fireAt).toEqual(new Date("2099-01-14T21:30:00.000Z"));

    const beforeTheAgentsExisted = new Date("2026-11-28T00:30:00.000Z");
    expect(await asApp(() => dueScheduledAgents(db, beforeTheAgentsExisted))).toEqual([]);

    const fireAt = new Date("2099-01-15T07:00:00.000Z");
    expect(await asApp(() => claimScheduledAgent(db, morning.id, fireAt, at))).toBe(true);
    expect(await asApp(() => claimScheduledAgent(db, morning.id, fireAt, at))).toBe(false);
    expect((await asApp(() => dueScheduledAgents(db, at))).map((row) => row.agentId)).toEqual([
      evening.id,
    ]);
    const later = new Date("2099-01-15T18:00:00.000Z");
    expect((await asApp(() => dueScheduledAgents(db, later))).map((row) => row.agentId)).toEqual([
      evening.id,
    ]);
    expect(
      await asApp(() =>
        claimScheduledAgent(db, evening.id, new Date("2099-01-15T21:30:00.000Z"), later),
      ),
    ).toBe(false);

    const nextDay = new Date("2099-01-16T22:00:00.000Z");
    expect(
      (await asApp(() => dueScheduledAgents(db, nextDay))).map((row) => row.agentId).sort(),
    ).toEqual([morning.id, evening.id].sort());

    await asApp(() => archiveCustomAgent(db, b, evening.id));
    expect((await asApp(() => dueScheduledAgents(db, nextDay))).map((row) => row.agentId)).toEqual([
      morning.id,
    ]);
  });

  it("refuses an agent past the workspace's active agent limit until one is archived", async () => {
    expect(MAX_ACTIVE_CUSTOM_AGENTS).toBe(25);
    const guest = await asApp(() => createGuestWorkspace(db));
    const saved: string[] = [];
    for (let index = 0; index < MAX_ACTIVE_CUSTOM_AGENTS; index += 1)
      saved.push(
        (await asApp(() => createCustomAgent(db, guest, spec(`capped-${String(index)}`)))).id,
      );
    await expect(
      asApp(() => createCustomAgent(db, guest, spec("one-too-many"))),
    ).rejects.toBeInstanceOf(AgentLimitError);
    expect((await asApp(() => listCustomAgents(db, guest))).length).toBe(MAX_ACTIVE_CUSTOM_AGENTS);
    const other = await asApp(() => createGuestWorkspace(db));
    await expect(
      asApp(() => createCustomAgent(db, other, spec("elsewhere"))),
    ).resolves.toBeDefined();
    expect(await asApp(() => archiveCustomAgent(db, guest, saved[0] ?? ""))).toBe(true);
    await expect(
      asApp(() => createCustomAgent(db, guest, spec("one-too-many"))),
    ).resolves.toMatchObject({ slug: "one-too-many" });
  });

  it("works for a no-login workspace", async () => {
    const guest = await asApp(() => createGuestWorkspace(db));
    const saved = await asApp(() => createCustomAgent(db, guest, spec("guest-agent")));
    expect(saved.workspaceId).toBe(guest.workspaceId);
    const token = await asApp(() => rotateAgentWebhookToken(db, guest, saved.id));
    expect((await asApp(() => resolveAgentWebhookToken(db, token)))?.userId).toBe(guest.userId);
  });
});

describe("agent memory recall", () => {
  it("ranks facts that match the message first, then the visitor's own, then the newest", async () => {
    const agent = await asApp(() => createCustomAgent(db, a, spec("recall-ranking")));
    const visitorKey = "a".repeat(64);
    const base = new Date("2026-11-01T10:00:00.000Z");
    await asApp(() =>
      rememberAgentFacts(db, a, {
        agentId: agent.id,
        visitorKey,
        runId: null,
        retentionDays: 90,
        facts: [{ scope: "visitor", text: "Dana is allergic to sesame seeds." }],
        now: base,
      }),
    );
    for (let index = 0; index < 14; index += 1)
      await asApp(() =>
        rememberAgentFacts(db, a, {
          agentId: agent.id,
          visitorKey: null,
          runId: null,
          retentionDays: 90,
          facts: [{ scope: "global", text: `The shop sold out of batch number ${String(index)}.` }],
          now: new Date(base.getTime() + (index + 1) * 60_000),
        }),
      );
    const request = {
      agentId: agent.id,
      visitorKey,
      includeVisitor: true,
      includeGlobal: true,
      limit: 3,
      now: new Date(base.getTime() + 3_600_000),
    };
    const relevant = await asApp(() =>
      recallAgentMemories(db, a, { ...request, query: "Which bread has no sesame in it?" }),
    );
    expect(relevant[0]?.fact).toBe("Dana is allergic to sesame seeds.");
    const recent = await asApp(() =>
      recallAgentMemories(db, a, { ...request, query: "hello there" }),
    );
    expect(recent.map((row) => row.fact)).toEqual([
      "Dana is allergic to sesame seeds.",
      "The shop sold out of batch number 13.",
      "The shop sold out of batch number 12.",
    ]);
  });
});
