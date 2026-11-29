import { expect, test } from "@playwright/test";
import { z } from "zod";

const enabled = process.env.DELEGATE_FAKE_RUNNER === "1" && process.env.DELEGATE_INTEROP === "1";

test.skip(!enabled, "Needs DELEGATE_FAKE_RUNNER=1 and DELEGATE_INTEROP=1 on the dev server");

test("manages an agent from Studio: knowledge, memory, usage, sharing and export", async ({
  page,
  baseURL,
}) => {
  const origin = baseURL ?? "http://localhost:3000";
  await page.goto("/studio/agents");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Build an agent. Put it anywhere.",
  );
  const created = await page.request.post(`${origin}/api/agents`, {
    headers: { origin },
    data: {
      spec: {
        name: "Bakery desk",
        slug: `bakery-desk-${String(Date.now())}`,
        instructions: "Answer bakery questions briefly.",
        roles: { main: "worker" },
        tools: [],
        knowledge: [],
        triggers: [{ kind: "manual" }],
        evals: [],
        approvals: { sideEffects: "ask" },
        model: { kind: "free" },
        version: 2,
      },
    },
  });
  expect(created.status()).toBe(201);
  const { id } = z.object({ id: z.uuid() }).parse(await created.json());

  await page.goto(`/studio/agents/${id}?tab=knowledge`);
  await page.getByLabel("Add text").fill("Opening hours");
  await page
    .getByRole("textbox", { name: "Text", exact: true })
    .fill("We open at 7:00 and close at 18:30 on weekdays.");
  await page.getByRole("button", { name: "Index text" }).click();
  await expect(page.getByText(/indexed · 1 chunks/)).toBeVisible();

  await page.getByRole("tab", { name: "Memory" }).click();
  await expect(page.getByText(/Memory is off for this agent/)).toBeVisible();

  await page.getByRole("tab", { name: "Usage and logs" }).click();
  await expect(page.getByText(/No runs yet/)).toBeVisible();

  await page.getByRole("tab", { name: "Share and embed" }).click();
  await page.getByRole("button", { name: "Turn public access on" }).click();
  await expect(page.getByRole("textbox", { name: /Embed snippet/ })).toHaveValue(
    new RegExp(`data-agent="${id}"`),
  );
  await expect(page.getByRole("textbox", { name: "Share link" })).toHaveValue(
    `${origin}/embed/${id}`,
  );

  await page.getByRole("tab", { name: "Export" }).click();
  await expect(page.getByRole("link", { name: /Download .*\.agent\.json/ })).toHaveAttribute(
    "href",
    `/api/agents/${id}/export`,
  );
});
