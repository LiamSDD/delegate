import type { ProjectList } from "@delegate/studio";
import { describe, expect, it } from "vitest";

import type { StudioResult } from "./api-client";
import { codeAllowance, createProjectListStore, projectEntries } from "./project-list-store";

const KIT = "11111111-1111-4111-8111-111111111111";
const CODE = "22222222-2222-4222-8222-222222222222";
const WORKSPACE = "33333333-3333-4333-8333-333333333333";

function list(overrides: Partial<ProjectList> = {}): ProjectList {
  return {
    projects: [
      {
        id: KIT,
        workspaceId: WORKSPACE,
        name: "Clinic booking",
        archetype: "landing",
        status: "active",
        headVersionId: null,
        activeRunId: null,
        versions: 1,
        createdAt: "2026-11-28T10:00:00.000Z",
        updatedAt: "2026-11-28T10:00:00.000Z",
        expiresAt: null,
      },
    ],
    allowance: {
      tier: "guest",
      projects: { used: 1, limit: 3 },
      storageFull: false,
      canPublish: false,
      githubLogin: null,
    },
    cards: { [KIT]: { previewPath: null, brand: null } },
    code: {
      projects: [
        {
          id: CODE,
          name: "Order tracker",
          templateId: "next-fullstack",
          headVersionId: null,
          activeRunId: null,
          versions: 0,
          head: null,
          createdAt: "2026-11-29T09:00:00.000Z",
          updatedAt: "2026-11-29T09:00:00.000Z",
          expiresAt: "2027-02-27T09:00:00.000Z",
          previewPath: null,
        },
      ],
      used: 1,
      limit: 1,
    },
    ...overrides,
  };
}

function deferred() {
  const pending: ((result: StudioResult<ProjectList>) => void)[] = [];
  let calls = 0;
  return {
    load: () =>
      new Promise<StudioResult<ProjectList>>((resolve) => {
        calls += 1;
        pending.push(resolve);
      }),
    calls: () => calls,
    resolve: (result: StudioResult<ProjectList>) => {
      pending.shift()?.(result);
    },
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("the shared project list", () => {
  it("fetches once for every consumer of the same navigation", async () => {
    const source = deferred();
    const store = createProjectListStore(source.load);
    store.ensure("/projects");
    store.ensure("/projects");
    expect(source.calls()).toBe(1);
    source.resolve({ ok: true, data: list() });
    await settle();
    store.ensure("/projects");
    expect(source.calls()).toBe(1);
    expect(store.getSnapshot().kind).toBe("ready");
  });

  it("fetches again after a navigation, even while a request is still in flight", async () => {
    const source = deferred();
    const store = createProjectListStore(source.load);
    store.ensure("/");
    store.ensure("/projects");
    expect(source.calls()).toBe(1);
    source.resolve({ ok: true, data: list() });
    await settle();
    expect(source.calls()).toBe(2);
    source.resolve({ ok: true, data: list() });
    await settle();
    store.ensure("/runs");
    expect(source.calls()).toBe(3);
  });

  it("keeps the last good list when a refresh fails, and reports the first failure", async () => {
    const source = deferred();
    const store = createProjectListStore(source.load);
    const failure = {
      ok: false as const,
      error: {
        status: 503,
        code: "not_available" as const,
        message: "busy",
        issues: [],
        retryAfterSeconds: null,
      },
    };
    store.ensure("/");
    source.resolve(failure);
    await settle();
    expect(store.getSnapshot().kind).toBe("error");
    void store.refresh();
    expect(store.getSnapshot().kind).toBe("loading");
    source.resolve({ ok: true, data: list() });
    await settle();
    void store.refresh();
    source.resolve(failure);
    await settle();
    expect(store.getSnapshot().kind).toBe("ready");
  });

  it("lists sites and code projects together, newest first, with the code allowance", () => {
    const entries = projectEntries(list());
    expect(entries.map((entry) => [entry.tier, entry.id])).toEqual([
      ["code", CODE],
      ["kit", KIT],
    ]);
    expect(codeAllowance(list())).toEqual({ used: 1, limit: 1, full: true });
    expect(codeAllowance(list({ code: undefined }))).toBeNull();
  });
});
