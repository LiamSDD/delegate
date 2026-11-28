import { expect, test, type Page } from "@playwright/test";

const BATCH = "00000000-0000-4000-8000-0000000000bb";

async function fakeAudit(page: Page): Promise<string> {
  await page.goto("/");
  const response = await page.request.post("/api/runs", {
    headers: { origin: new URL(page.url()).origin, "content-type": "application/json" },
    data: { missionId: "automation-audit", input: { url: "https://acme.example" } },
  });
  expect(response.status()).toBe(201);
  const body = (await response.json()) as { runId: string };
  return body.runId;
}

test("Build all queues one build per suggestion and shows each row's place", async ({ page }) => {
  const runId = await fakeAudit(page);
  const keys: string[] = [];
  let statusCalls = 0;
  await page.route(`**/api/runs/${runId}/build-all`, async (route) => {
    const body = route.request().postDataJSON() as { keys: string[] };
    keys.push(...body.keys);
    await route.fulfill({ json: { batchRunId: BATCH, items: body.keys.length } });
  });
  await page.route(`**/api/runs/${runId}/build`, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    statusCalls += 1;
    await route.fulfill({
      json: {
        batchRunId: keys.length === 0 ? null : BATCH,
        builds: keys.map((key, index) => ({ key, state: "queued", position: index + 1 })),
      },
    });
  });
  await page.goto(`/runs/${runId}`);
  const tab = page.getByRole("tab", { name: "Audit" });
  await tab.waitFor({ state: "attached", timeout: 30_000 }).catch(() => undefined);
  if (await tab.isVisible()) await tab.click();
  const buildAll = page.getByRole("button", { name: "Build all (6)" });
  const shown = await buildAll
    .waitFor({ timeout: 30_000 })
    .then(() => true)
    .catch(() => false);
  test.skip(
    !shown,
    "Start the dev server with DELEGATE_FAKE_RUNNER=1, DELEGATE_STUDIO=1 and DELEGATE_BUILD_FROM_SUGGESTIONS=1 to run the build screens.",
  );
  await buildAll.click();
  await expect.poll(() => keys.length).toBe(6);
  const rows = page.locator("[data-build-row]");
  await expect(rows).toHaveCount(6);
  for (let index = 0; index < 6; index += 1)
    await expect(rows.nth(index)).toContainText(
      new RegExp(`Waiting for a build slot \\(position ${String(index + 1)}\\)|Building…`),
    );
  expect(statusCalls).toBeGreaterThan(0);
  await expect(page.getByText(/guest|github/i)).toHaveCount(0);
});
