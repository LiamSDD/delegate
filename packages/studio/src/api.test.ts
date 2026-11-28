import { describe, expect, it } from "vitest";

import {
  CreateChangeRequestSchema,
  CreateProjectRequestSchema,
  ProjectViewSchema,
  STUDIO_API,
  StartShipRequestSchema,
  StudioApiErrorSchema,
  StudioShipDecisionRequestSchema,
  tierLimits,
} from "./api";

const PROJECT = "11111111-1111-4111-8111-111111111111";
const VERSION = "22222222-2222-4222-8222-222222222222";

describe("studio REST contract", () => {
  it("names every route the web app serves", () => {
    expect(STUDIO_API.projects).toBe("/api/studio/projects");
    expect(STUDIO_API.changes(PROJECT)).toBe(`/api/studio/projects/${PROJECT}/changes`);
    expect(STUDIO_API.version(PROJECT, VERSION)).toBe(
      `/api/studio/projects/${PROJECT}/versions/${VERSION}`,
    );
    expect(STUDIO_API.shipDecision(VERSION)).toBe(`/api/studio/ship/${VERSION}/decision`);
  });

  it("creates a project from words only: the client never picks an id, a kit or a model", () => {
    expect(CreateProjectRequestSchema.safeParse({ brief: "A habit tracker" }).success).toBe(true);
    for (const extra of ["projectId", "kitVersion", "model", "spec"])
      expect(
        CreateProjectRequestSchema.safeParse({ brief: "A habit tracker", [extra]: "x" }).success,
        extra,
      ).toBe(false);
  });

  it("takes a change as words or as direct edits, never both", () => {
    const base = { parentVersionId: VERSION };
    expect(CreateChangeRequestSchema.safeParse({ ...base, request: "Add an FAQ" }).success).toBe(
      true,
    );
    expect(
      CreateChangeRequestSchema.safeParse({ ...base, ops: [{ op: "remove_page", pageId: "faq" }] })
        .success,
    ).toBe(true);
    expect(CreateChangeRequestSchema.safeParse(base).success).toBe(false);
  });

  it("binds a ship decision to the spec hash the reviewer saw", () => {
    expect(StudioShipDecisionRequestSchema.safeParse({ decision: "approved" }).success).toBe(false);
    expect(
      StudioShipDecisionRequestSchema.safeParse({ decision: "approved", specHash: "a".repeat(64) })
        .success,
    ).toBe(true);
    expect(StartShipRequestSchema.safeParse({ target: "share", versionId: VERSION }).success).toBe(
      true,
    );
    expect(
      StartShipRequestSchema.safeParse({ target: "share", versionId: VERSION, expiresInDays: 90 })
        .success,
    ).toBe(false);
  });

  it("describes a fresh project with no version, no preview and a guest allowance", () => {
    const view = {
      project: {
        id: PROJECT,
        workspaceId: VERSION,
        name: "Paws of Leeds",
        archetype: "landing",
        status: "active",
        headVersionId: null,
        activeRunId: null,
        versions: 0,
        createdAt: "2026-11-25T10:00:00.000Z",
        updatedAt: "2026-11-25T10:00:00.000Z",
        expiresAt: "2026-12-02T10:00:00.000Z",
      },
      head: null,
      versions: [],
      versionLimit: tierLimits("guest").versionsPerProject,
      activeRun: null,
      preview: null,
      publications: [],
      allowance: {
        tier: "guest",
        projects: { used: 1, limit: tierLimits("guest").projects },
        storageFull: false,
        canPublish: false,
        githubLogin: null,
      },
    };
    expect(ProjectViewSchema.safeParse(view).success).toBe(true);
    expect(ProjectViewSchema.safeParse({ ...view, secret: "x" }).success).toBe(false);
    expect(tierLimits("connected").projects).toBeGreaterThan(tierLimits("guest").projects);
  });

  it("types every error body", () => {
    expect(
      StudioApiErrorSchema.safeParse({ error: { code: "storage_full", message: "Full today" } })
        .success,
    ).toBe(true);
    expect(
      StudioApiErrorSchema.safeParse({ error: { code: "teapot", message: "x" } }).success,
    ).toBe(false);
  });
});
