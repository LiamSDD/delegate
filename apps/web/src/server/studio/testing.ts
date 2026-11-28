import { expect } from "vitest";

import type { ApiDeps } from "../api";
import type { AppDatabase } from "../db";
import { createFakeRunner } from "../fake-runner";
import type { MissionRunner } from "../mission-runner";
import { createRunRegistry } from "../run-registry";
import { createRateLimiter } from "../session";

export const STUDIO_TEST_ORIGIN = "http://localhost:3000";
export const STUDIO_OFF = { NODE_ENV: "production", DELEGATE_STUDIO: "0" };
export const STUDIO_ON = {
  NODE_ENV: "development",
  DELEGATE_STUDIO: "1",
  DELEGATE_STUDIO_CODE_GUESTS: "1",
};
export const STUDIO_TEST_SECRET = "s".repeat(32);

export type StudioTestDeps = ApiDeps & { tasks: (() => Promise<void>)[] };

export function studioTestDeps(
  app: AppDatabase | null,
  runner: MissionRunner | null = null,
  overrides: Partial<ApiDeps> = {},
): StudioTestDeps {
  const tasks: (() => Promise<void>)[] = [];
  return {
    app: () =>
      app === null ? Promise.reject(new Error("no database in this test")) : Promise.resolve(app),
    secret: () => STUDIO_TEST_SECRET,
    guestLimiter: createRateLimiter({ limit: 5, windowMs: 3_600_000 }),
    ipLimiter: createRateLimiter({ limit: 50, windowMs: 3_600_000 }),
    registry: createRunRegistry(),
    runner: () =>
      runner === null
        ? { execution: "simulated", run: createFakeRunner({ delayMs: 0 }) }
        : { execution: "live", run: runner },
    schedule: (task) => {
      tasks.push(task);
    },
    production: false,
    tasks,
    ...overrides,
  };
}

export function studioTestRequest(path: string, init: RequestInit = {}): Request {
  return new Request(`${STUDIO_TEST_ORIGIN}${path}`, {
    ...init,
    headers: { origin: STUDIO_TEST_ORIGIN, host: "localhost:3000", ...(init.headers as object) },
  });
}

async function errorCode(response: Response): Promise<string> {
  return ((await response.json()) as { error: { code: string } }).error.code;
}

export async function expectStudioStub(
  call: (env: Record<string, string>) => Promise<Response>,
): Promise<void> {
  const off = await call(STUDIO_OFF);
  expect(off.status).toBe(404);
  expect(off.headers.get("cache-control")).toBe("no-store");
  expect(off.headers.get("x-robots-tag")).toContain("noindex");
  expect(await errorCode(off)).toBe("not_available");
  const on = await call(STUDIO_ON);
  expect(on.status).toBe(501);
  expect(await errorCode(on)).toBe("not_implemented");
}
