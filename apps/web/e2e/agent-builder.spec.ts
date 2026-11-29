import { expect, test } from "@playwright/test";

const enabled = process.env.DELEGATE_FAKE_RUNNER === "1" && process.env.DELEGATE_INTEROP === "1";

test.skip(
  !enabled,
  "Needs DELEGATE_FAKE_RUNNER=1 and DELEGATE_INTEROP=1 on the dev server (the agent builder ships off)",
);

test("creates an agent from support-triage, saves it and gets a reply in the test chat", async ({
  page,
}) => {
  await page.goto("/agents/new");
  await expect(page).toHaveURL(/\/studio\/agents\/new$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Build an agent");
  await page.getByLabel("Support triage").check();
  await page.getByLabel("Name", { exact: true }).first().fill("Ticket sorter");
  await page.getByRole("button", { name: "Start from this template" }).click();
  await expect(page.getByRole("textbox", { name: "Instructions" })).toHaveValue(/urgency/);
  await page.getByRole("button", { name: "Save agent" }).click();
  await expect(page).toHaveURL(/\/studio\/agents\/[0-9a-f-]{36}\?tab=chat$/, { timeout: 30_000 });
  await expect(page.getByRole("tab", { name: "Test chat" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.getByLabel("Message").fill("Sort today's tickets");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText(/Simulated reply from Ticket sorter/)).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByRole("link", { name: "Open the run" })).toBeVisible();
});

test("refuses to save while the definition does not parse", async ({ page }) => {
  await page.goto("/studio/agents/new");
  const save = page.getByRole("button", { name: "Save agent" });
  await expect(save).toBeDisabled();
  await page.getByLabel("Blank agent").check();
  await page.getByRole("button", { name: "Start from this template" }).click();
  await expect(save).toBeEnabled();
  await page.getByLabel("Slug").fill("Bad Slug");
  await expect(save).toBeDisabled();
  await expect(page.getByText("Use lowercase letters, digits and hyphens.")).toBeVisible();
});
