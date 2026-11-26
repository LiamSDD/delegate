import { STUDIO_API } from "@delegate/studio";
import { describe, expect, it } from "vitest";

import { createStudioClient, type StudioFetcher } from "./api-client";
import { FIXTURE_PROJECT_ID, FIXTURE_V1, projectFixture } from "./testing/fixtures";

interface Recorded {
  path: string;
  init: RequestInit | undefined;
}

function recorder(respond: (path: string) => Response): {
  fetcher: StudioFetcher;
  calls: Recorded[];
} {
  const calls: Recorded[] = [];
  return {
    calls,
    fetcher: (path, init) => {
      calls.push({ path, init });
      return Promise.resolve(respond(path));
    },
  };
}

describe("Studio API client", () => {
  it("parses a project view and refuses a reply that does not match the contract", async () => {
    const { view } = projectFixture();
    const ok = createStudioClient(recorder(() => Response.json(view)).fetcher);
    const result = await ok.getProject(FIXTURE_PROJECT_ID);
    expect(result.ok && result.data.project.id).toBe(FIXTURE_PROJECT_ID);

    const bad = createStudioClient(recorder(() => Response.json({ project: {} })).fetcher);
    const refused = await bad.getProject(FIXTURE_PROJECT_ID);
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.error.code).toBe("unexpected");
  });

  it("passes the server's error code, message and retry-after through", async () => {
    const client = createStudioClient(
      recorder(() =>
        Response.json(
          { error: { code: "rate_limited", message: "Slow down." } },
          { status: 429, headers: { "retry-after": "12" } },
        ),
      ).fetcher,
    );
    const result = await client.createChange(FIXTURE_PROJECT_ID, {
      parentVersionId: FIXTURE_V1,
      request: "Make it blue",
    });
    expect(result).toEqual({
      ok: false,
      error: {
        status: 429,
        code: "rate_limited",
        message: "Slow down.",
        issues: [],
        retryAfterSeconds: 12,
      },
    });
  });

  it("sends a restore as { parentVersionId, restoreVersionId } and never as a list of operations", async () => {
    const { fetcher, calls } = recorder(() =>
      Response.json({ projectId: FIXTURE_PROJECT_ID, runId: FIXTURE_V1 }, { status: 202 }),
    );
    await createStudioClient(fetcher).createChange(FIXTURE_PROJECT_ID, {
      parentVersionId: FIXTURE_V1,
      restoreVersionId: FIXTURE_V1,
    });
    expect(calls[0]?.path).toBe(STUDIO_API.changes(FIXTURE_PROJECT_ID));
    expect(JSON.parse(calls[0]?.init?.body as string)).toEqual({
      parentVersionId: FIXTURE_V1,
      restoreVersionId: FIXTURE_V1,
    });
  });

  it("validates a change before sending it, and sends nothing that is two kinds at once", async () => {
    const { fetcher, calls } = recorder(() => Response.json({}));
    const result = await createStudioClient(fetcher).createChange(FIXTURE_PROJECT_ID, {
      parentVersionId: FIXTURE_V1,
      request: "x",
      restoreVersionId: FIXTURE_V1,
    });
    expect(result.ok).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("creates a project from a brief with an optional CSV and fromRunId, and nothing else", async () => {
    const { view } = projectFixture();
    const { fetcher, calls } = recorder(() =>
      Response.json(
        { projectId: FIXTURE_PROJECT_ID, runId: FIXTURE_V1, scaffoldVersionId: FIXTURE_V1, view },
        { status: 201 },
      ),
    );
    const client = createStudioClient(fetcher);
    const started = await client.createProject({
      brief: "A tracker for my reading",
      csv: { name: "books", text: "title\nDune\n" },
    });
    expect(started.ok).toBe(true);
    const forged = await client.createProject({
      brief: "A site",
      facts: [{ id: "f1", text: "We won every award" }],
    } as never);
    expect(forged.ok).toBe(false);
    expect(calls).toHaveLength(1);
  });

  it("reports a network failure as offline", async () => {
    const client = createStudioClient(() => Promise.reject(new TypeError("fetch failed")));
    const result = await client.listProjects();
    expect(!result.ok && result.error.code).toBe("network");
  });

  it("reads calls and tokens of a run from its view", async () => {
    const client = createStudioClient(
      recorder(() =>
        Response.json({
          run: {},
          view: { totals: { inputTokens: 1200, outputTokens: 300 }, deliverable: null },
        }),
      ).fetcher,
    );
    const usage = await client.runUsage(FIXTURE_V1);
    expect(usage).toEqual({ ok: true, data: { tokens: 1500, artifact: null } });
  });
});
