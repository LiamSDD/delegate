import { expect, test, type Page, type Request } from "@playwright/test";
import { STUDIO_API, STUDIO_COPY, studioPath } from "@delegate/studio";

import {
  FIXTURE_PROJECT_ID,
  FIXTURE_RUN_CREATE,
  FIXTURE_V0,
  FIXTURE_V1,
  projectFixture,
  projectListFixture,
  type ProjectFixtureOptions,
} from "../src/lib/studio/testing/fixtures";

interface World {
  posts: { path: string; body: unknown }[];
}

async function serveStudio(
  page: Page,
  options: ProjectFixtureOptions & {
    list?: "empty" | "one" | "limit" | "storage";
    project?: "ok" | "missing";
  } = {},
): Promise<World> {
  const world: World = { posts: [] };
  const fixture = projectFixture(options);
  const list =
    options.list === "empty"
      ? projectListFixture([])
      : options.list === "limit"
        ? projectListFixture([fixture.view.project], { projects: { used: 3, limit: 3 } })
        : options.list === "storage"
          ? projectListFixture([], { storageFull: true })
          : projectListFixture([fixture.view.project]);
  await page.route("**/api/studio/**", async (route) => {
    const request: Request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === "POST") {
      world.posts.push({ path, body: request.postDataJSON() as unknown });
      if (path === STUDIO_API.projects)
        return route.fulfill({
          status: 201,
          json: {
            projectId: FIXTURE_PROJECT_ID,
            runId: FIXTURE_RUN_CREATE,
            scaffoldVersionId: FIXTURE_V0,
            view: projectFixture({ stage: "scaffold" }).view,
          },
        });
      return route.fulfill({
        status: 202,
        json: { projectId: FIXTURE_PROJECT_ID, runId: FIXTURE_RUN_CREATE },
      });
    }
    if (path === STUDIO_API.projects) return route.fulfill({ json: list });
    if (path === STUDIO_API.project(FIXTURE_PROJECT_ID))
      return options.project === "missing"
        ? route.fulfill({
            status: 404,
            json: { error: { code: "not_found", message: "No such project." } },
          })
        : route.fulfill({ json: fixture.view });
    for (const [id, version] of fixture.versions)
      if (path === STUDIO_API.version(FIXTURE_PROJECT_ID, id))
        return route.fulfill({ json: version });
    return route.fulfill({
      status: 404,
      json: { error: { code: "not_found", message: "Not in this fixture." } },
    });
  });
  await page.route("**/api/runs/**", (route) =>
    route.fulfill({
      json: {
        run: {},
        view: { totals: { inputTokens: 1000, outputTokens: 200 }, deliverable: null },
      },
    }),
  );
  return world;
}

async function requireStudio(page: Page): Promise<void> {
  await page.goto("/studio");
  const off = await page.getByText(STUDIO_COPY.notAvailable.title).isVisible();
  const building = await page.getByText("this screen is not built yet").isVisible();
  test.skip(
    off || building,
    "Start the dev server with DELEGATE_STUDIO=1 and DELEGATE_FAKE_RUNNER=1 to run the Studio screens.",
  );
}

test.describe("Studio", () => {
  test("creates a project from a description and lands on the scaffold", async ({ page }) => {
    const world = await serveStudio(page, { list: "empty", stage: "scaffold" });
    await requireStudio(page);
    await expect(page.getByText("No projects yet.")).toBeVisible();
    await page
      .getByLabel("Describe the site or app to build")
      .fill("A landing page for my dog-walking business in Leeds with booking requests");
    await page.getByRole("button", { name: /Build/ }).click();
    await page.waitForURL(`**${studioPath(FIXTURE_PROJECT_ID)}`);
    expect(world.posts).toEqual([
      {
        path: STUDIO_API.projects,
        body: {
          brief: "A landing page for my dog-walking business in Leeds with booking requests",
        },
      },
    ]);
    await expect(page.getByText(STUDIO_COPY.scaffold.body).first()).toBeVisible();
  });

  test("shows a version with its badges and open checks", async ({ page }) => {
    await serveStudio(page, { stage: "built" });
    await requireStudio(page);
    await page.goto(studioPath(FIXTURE_PROJECT_ID));
    await expect(page.getByRole("article", { name: "Version 1" })).toContainText(
      STUDIO_COPY.mixed.badge,
    );
    await expect(page.getByText(/, 2 open/).first()).toBeVisible();
    await page.getByRole("tab", { name: /Checks/ }).click();
    await expect(page.getByText("Text meets AA contrast")).toBeVisible();
    await expect(page.getByText(STUDIO_COPY.browserChecks.body)).toBeVisible();
  });

  test("five inline edits and Save send exactly one change; Discard sends none", async ({
    page,
  }) => {
    const world = await serveStudio(page, { stage: "built" });
    await requireStudio(page);
    await page.goto(studioPath(FIXTURE_PROJECT_ID));
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const headline = page.getByLabel("Headline", { exact: true });
    for (const value of ["H", "Ha", "Hap", "Happy", "Happy dogs"]) await headline.fill(value);
    await page.getByRole("button", { name: "Discard" }).click();
    expect(world.posts).toHaveLength(0);
    for (const value of ["H", "Ha", "Hap", "Happy", "Happy dogs"]) await headline.fill(value);
    await page.getByRole("button", { name: "Save as a version" }).click();
    await expect.poll(() => world.posts.length).toBe(1);
    expect(world.posts[0]).toMatchObject({
      path: STUDIO_API.changes(FIXTURE_PROJECT_ID),
      body: {
        parentVersionId: FIXTURE_V1,
        ops: [
          { op: "set_slots", blockId: "hero", slots: { headline: "Happy dogs" }, source: "user" },
        ],
      },
    });
  });

  test("compares two versions and restores with restoreVersionId", async ({ page }) => {
    const world = await serveStudio(page, { stage: "built" });
    await requireStudio(page);
    await page.goto(studioPath(FIXTURE_PROJECT_ID));
    await page.getByRole("button", { name: "Compare with v0" }).click();
    await expect(page.getByRole("heading", { name: "Compare versions" })).toBeVisible();
    await expect(page.getByText("Changes by block")).toBeVisible();
    await page.getByRole("button", { name: "Close" }).click();
    await page
      .getByRole("article", { name: "Version 0" })
      .getByRole("button", { name: "Restore" })
      .click();
    await expect.poll(() => world.posts.length).toBe(1);
    expect(world.posts[0]?.body).toEqual({
      parentVersionId: FIXTURE_V1,
      restoreVersionId: FIXTURE_V0,
    });
  });

  test("at the version cap says so and branches into a new project", async ({ page }) => {
    const world = await serveStudio(page, { stage: "built", versionLimit: 2 });
    await requireStudio(page);
    await page.goto(studioPath(FIXTURE_PROJECT_ID));
    await expect(page.getByText(STUDIO_COPY.versionLimit)).toBeVisible();
    await page.getByRole("button", { name: "Branch into a new project" }).click();
    await expect
      .poll(() => world.posts.map((post) => post.path))
      .toEqual([STUDIO_API.branch(FIXTURE_PROJECT_ID)]);
    expect(world.posts[0]?.body).toEqual({ versionId: FIXTURE_V1 });
  });

  test("designs the empty, limit, storage and missing-project states", async ({ page }) => {
    await serveStudio(page, { list: "limit" });
    await requireStudio(page);
    await expect(page.getByText("Project limit reached")).toBeVisible();
    await page.unrouteAll();
    await serveStudio(page, { list: "storage" });
    await page.goto("/studio");
    await expect(page.getByText(STUDIO_COPY.storageFull).first()).toBeVisible();
    await page.unrouteAll();
    await serveStudio(page, { project: "missing" });
    await page.goto(studioPath(FIXTURE_PROJECT_ID));
    await expect(page.getByRole("alert")).toContainText("No project with this link");
  });
});
