import {
  AttachmentUploadedSchema,
  ProjectStartedSchema,
  ProjectViewSchema,
  StudioApiErrorSchema,
  StudioCreateInputSchema,
  type Attachment,
} from "@delegate/studio";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { type AppDatabase, createPgliteAppDatabase } from "../../db";
import type { MissionRunArgs, MissionRunner } from "../../mission-runner";
import { appendEvent, getRunRecord } from "../../runs";
import { resolveGuest, signSession, type GuestSession } from "../../session";
import { studioMissionDeps } from "../deps";
import { handleCreateProject, handleGetProject } from "../projects-api";
import { STUDIO_ON, STUDIO_TEST_ORIGIN, STUDIO_TEST_SECRET, studioTestDeps } from "../testing";
import { TINY_PNG, tinyPdf } from "./__fixtures__/build";
import { handleUploadAttachment } from "./api";
import { attachmentImages } from "./store";

let app: AppDatabase;

beforeAll(async () => {
  app = await createPgliteAppDatabase();
});

afterAll(async () => {
  await app.close();
});

interface Guest {
  session: GuestSession;
  cookie: string;
}

async function guest(): Promise<Guest> {
  const { session } = await resolveGuest(app, undefined, STUDIO_TEST_SECRET);
  return { session, cookie: `delegate_session=${signSession(session, STUDIO_TEST_SECRET)}` };
}

let address = 40;

function headers(owner: Guest): Record<string, string> {
  address += 1;
  return {
    host: "localhost:3000",
    origin: STUDIO_TEST_ORIGIN,
    cookie: owner.cookie,
    "x-forwarded-for": `198.51.100.${String(address)}`,
  };
}

function deps(runner: MissionRunner, vision: boolean) {
  return studioTestDeps(app, runner, {
    studio: (target, ctx) => studioMissionDeps(target, ctx, STUDIO_ON),
    attachmentVision: () => Promise.resolve(vision),
  });
}

function recorder(): { runner: MissionRunner; calls: MissionRunArgs[] } {
  const calls: MissionRunArgs[] = [];
  return {
    calls,
    runner: (args) => {
      calls.push(args);
      return Promise.resolve({ status: "completed" });
    },
  };
}

async function upload(
  owner: Guest,
  target: ReturnType<typeof deps>,
  name: string,
  bytes: Uint8Array,
): Promise<Response> {
  const form = new FormData();
  form.set("file", new File([new Uint8Array(bytes)], name));
  return handleUploadAttachment(
    new Request(`${STUDIO_TEST_ORIGIN}/api/studio/attachments`, {
      method: "POST",
      headers: headers(owner),
      body: form,
    }),
    target,
    STUDIO_ON,
  );
}

async function uploaded(
  owner: Guest,
  target: ReturnType<typeof deps>,
  name: string,
  bytes: Uint8Array,
): Promise<Attachment> {
  const response = await upload(owner, target, name, bytes);
  expect(response.status).toBe(201);
  return AttachmentUploadedSchema.parse(await response.json()).attachment;
}

function create(owner: Guest, target: ReturnType<typeof deps>, body: unknown): Promise<Response> {
  return handleCreateProject(
    new Request(`${STUDIO_TEST_ORIGIN}/api/studio/projects`, {
      method: "POST",
      headers: { ...headers(owner), "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    target,
    STUDIO_ON,
  );
}

const BRIEF = "A landing page for Cafe Lumen, a riverside cafe in York";

describe("attaching files to a Studio build", () => {
  it("reads each upload on the server and reports what it found", async () => {
    const owner = await guest();
    const target = deps(recorder().runner, false);
    const pdf = await uploaded(
      owner,
      target,
      "menu.pdf",
      tinyPdf(["Cafe Lumen menu", "Flat white 3.50"]),
    );
    expect(pdf).toMatchObject({ name: "menu.pdf", format: "PDF", status: "read" });
    expect(pdf.chars).toBeGreaterThan(20);
    const png = await uploaded(owner, target, "logo.png", TINY_PNG);
    expect(png.status).toBe("image_unseen");
    expect(png.note).toMatch(/can see images/);
    const exe = await upload(owner, target, "setup.exe", Uint8Array.from([0x4d, 0x5a, 0, 0]));
    expect(exe.status).toBe(415);
    expect(StudioApiErrorSchema.parse(await exe.json()).error.message).toMatch(/not accepted/);
  });

  it("carries the extracted text into the run input and keeps image bytes out of it", async () => {
    const owner = await guest();
    const runs = recorder();
    const target = deps(runs.runner, true);
    const pdf = await uploaded(
      owner,
      target,
      "menu.pdf",
      tinyPdf(["Cafe Lumen menu", "Flat white 3.50"]),
    );
    const png = await uploaded(owner, target, "logo.png", TINY_PNG);
    expect(png.status).toBe("image");

    const response = await create(owner, target, {
      brief: BRIEF,
      attachments: [pdf.sha256, png.sha256],
    });
    expect(response.status).toBe(201);
    const started = ProjectStartedSchema.parse(await response.json());
    await appendEvent(
      app,
      {
        runId: started.runId,
        workspaceId: owner.session.workspaceId,
        userId: owner.session.userId,
      },
      {
        type: "studio.attachments.read",
        stepId: "brief",
        payload: {
          files: [
            {
              sha256: pdf.sha256,
              name: pdf.name,
              mediaType: pdf.mediaType,
              kind: pdf.kind,
              format: pdf.format,
              bytes: pdf.bytes,
              status: "read",
              charsUsed: pdf.chars,
              facts: 2,
              injectionSuspected: false,
            },
          ],
          facts: [],
        },
      },
    );
    while (target.tasks.length > 0) await target.tasks.shift()?.();

    const record = await getRunRecord(app, owner.session.userId, started.runId);
    const input = StudioCreateInputSchema.parse(record?.input);
    expect(input.attachments?.map((file) => [file.name, file.status])).toEqual([
      ["menu.pdf", "read"],
      ["logo.png", "image"],
    ]);
    expect(input.attachments?.[0]?.text).toContain("Flat white 3.50");
    expect(input.attachments?.[1]?.text).toBeUndefined();
    expect(JSON.stringify(record?.input)).not.toContain(Buffer.from(TINY_PNG).toString("base64"));
    expect(runs.calls[0]?.input).toMatchObject({ attachments: input.attachments });

    const stored = await attachmentImages(app, owner.session).image(png.sha256);
    expect(stored?.mediaType).toBe("image/png");
    expect(stored?.bytes).toEqual(TINY_PNG);
    const other = await guest();
    expect(await attachmentImages(app, other.session).image(png.sha256)).toBeNull();

    const viewed = await handleGetProject(
      new Request(`${STUDIO_TEST_ORIGIN}/api/studio/projects/${started.projectId}`, {
        headers: headers(owner),
      }),
      started.projectId,
      target,
      STUDIO_ON,
    );
    const view = ProjectViewSchema.parse(await viewed.json());
    expect(view.filesUsed).toEqual([
      { runId: started.runId, files: [expect.objectContaining({ name: "menu.pdf", facts: 2 })] },
    ]);
  });

  it("refuses a build that names a file this workspace never attached", async () => {
    const owner = await guest();
    const other = await guest();
    const target = deps(recorder().runner, true);
    const theirs = await uploaded(
      other,
      target,
      "notes.md",
      new TextEncoder().encode("# Secret plans"),
    );
    const response = await create(owner, target, { brief: BRIEF, attachments: [theirs.sha256] });
    expect(response.status).toBe(400);
    expect(StudioApiErrorSchema.parse(await response.json()).error.message).toMatch(
      /Attach it again/,
    );
  });
});
