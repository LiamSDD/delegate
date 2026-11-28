import { type ChildProcess, spawn } from "node:child_process";
import path from "node:path";

import { expect, test } from "@playwright/test";

const DELEGATE = "http://localhost:3000";
const PUBLIC = process.env.STUDIO_PUBLIC_E2E_ORIGIN ?? "http://127.0.0.1:3100";
const SLUG = "AbCdEfGhIjKlMnOpQrStUv";

let server: ChildProcess | null = null;

async function reachable(url: string): Promise<boolean> {
  try {
    await fetch(url, { redirect: "manual" });
    return true;
  } catch {
    return false;
  }
}

test.beforeAll(async () => {
  if (await reachable(`${PUBLIC}/robots.txt`)) return;
  const root = path.join(import.meta.dirname, "..", "..", "..");
  server = spawn("pnpm", ["--filter", "@delegate/public-sites", "dev"], {
    cwd: root,
    env: { ...process.env, PUBLIC_READER_DATABASE_URL: "" },
    stdio: "ignore",
  });
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (await reachable(`${PUBLIC}/robots.txt`)) return;
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  throw new Error(`The public site did not start on ${PUBLIC}`);
});

test.afterAll(() => {
  server?.kill();
});

test.describe("the public origin for visitor pages", () => {
  test("sets no cookie, carries noindex everywhere and disallows crawlers", async ({ request }) => {
    for (const route of ["/", `/p/${SLUG}`, "/robots.txt", "/no-such-page"]) {
      const response = await request.get(`${PUBLIC}${route}`);
      expect(response.headers()["set-cookie"], route).toBeUndefined();
      expect(response.headers()["x-robots-tag"], route).toContain("noindex");
    }
    expect(await (await request.get(`${PUBLIC}/robots.txt`)).text()).toBe(
      "User-agent: *\nDisallow: /\n",
    );
  });

  test("exposes no Delegate API, session or page", async ({ request }) => {
    for (const route of [
      "/api/runs",
      "/api/session",
      "/api/studio/projects",
      `/api/studio/public/${SLUG}`,
      "/studio",
      "/control",
    ]) {
      const response = await request.get(`${PUBLIC}${route}`, { maxRedirects: 0 });
      expect(response.status(), route).toBe(404);
    }
    const report = await request.post(`${PUBLIC}/r/${SLUG}`, {
      headers: { origin: "https://attacker.example", "sec-fetch-site": "cross-site" },
      form: { reason: "phishing" },
      maxRedirects: 0,
    });
    expect(report.status()).toBe(403);
  });

  test("keeps Delegate's cookie off the public origin and Delegate's API closed to it", async ({
    page,
    context,
  }) => {
    await page.goto(DELEGATE);
    await page.request.get(`${DELEGATE}/api/runs`).catch(() => undefined);
    await page.goto(`${PUBLIC}/`);
    expect(await context.cookies(PUBLIC)).toEqual([]);
    const outcome = await page.evaluate(async (delegate) => {
      try {
        const response = await fetch(`${delegate}/api/runs`, { credentials: "include" });
        return `read ${String(response.status)}`;
      } catch {
        return "blocked";
      }
    }, DELEGATE);
    expect(outcome).toBe("blocked");
  });

  test("refuses the framed content URL opened top-level", async ({ request }) => {
    const response = await request.get(`${PUBLIC}/api/studio/content/${SLUG}/`, {
      headers: { "sec-fetch-dest": "document" },
    });
    expect(response.status()).toBe(403);
    expect(await response.text()).toContain(`/p/${SLUG}`);
  });

  test("states what the origin is on its home page, with no script", async ({ page }) => {
    const response = await page.goto(`${PUBLIC}/`);
    expect(response?.headers()["content-security-policy"]).toContain("script-src 'none'");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "User pages made with Delegate",
    );
    expect(await page.locator("script").count()).toBe(0);
  });
});
