import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { STUDIO_RETENTION } from "@delegate/studio";
import { describe, expect, it } from "vitest";

import { SESSION_MAX_AGE_SECONDS } from "@/server/session";

import { RETENTION_DAYS, RETENTION_NOTE } from "./retention";

const MIGRATION = fileURLToPath(
  new URL("../../../../packages/db/migrations/0026_open_access_retention.sql", import.meta.url),
);

describe("90-day retention", () => {
  it("is one number across the cookie, Studio projects, the database and the copy", () => {
    expect(RETENTION_DAYS).toBe(90);
    expect(SESSION_MAX_AGE_SECONDS).toBe(RETENTION_DAYS * 86_400);
    expect(STUDIO_RETENTION.guest.projectDays).toBe(RETENTION_DAYS);
    expect(STUDIO_RETENTION.connected.projectDays).toBe(RETENTION_DAYS);
    const sql = readFileSync(MIGRATION, "utf8");
    expect(sql).toContain(`NEW.retention_days := ${String(RETENTION_DAYS)};`);
    expect(sql).toContain(`"retention_days" <= ${String(RETENTION_DAYS)}`);
    expect(RETENTION_NOTE).toBe("Runs are kept for 90 days, then deleted.");
  });
});
