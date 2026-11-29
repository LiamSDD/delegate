import {
  StudioAttachmentsReadPayloadSchema,
  type AttachmentImageStore,
  type StudioAttachmentInput,
  type StudioCreateInput,
} from "@delegate/studio";
import { sha256Hex } from "@delegate/studio/node";
import { describe, expect, it } from "vitest";

import { type RunEventDraft } from "../../events";
import { parseModelsConfig } from "../../models";
import { type ModelRequest, type ModelStreamEvent } from "../../providers/types";
import { ATTACHMENT_READ_COPY } from "../../quarantine/attachments";
import { loadRuntimePrompts } from "../../server";
import { TEST_MODELS_CONFIG, scriptedProvider, testRun, textTurn } from "../../testing/fakes";
import { runStudio } from "./run";
import {
  STUDIO_TEST_NOW,
  createStudioProject,
  promptKind,
  studioTurn,
  userText,
} from "./testing/fixtures";

const prompts = loadRuntimePrompts();

const MENU_TEXT =
  "Cafe Lumen menu. We serve flat whites from 8am daily on the river terrace. Cardamom buns are baked every morning.";
const PNG = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  ),
);
const PNG_SHA = sha256Hex(PNG);
const MENU_SHA = sha256Hex(MENU_TEXT);

const MENU: StudioAttachmentInput = {
  sha256: MENU_SHA,
  name: "menu.pdf",
  mediaType: "application/pdf",
  kind: "document",
  format: "PDF",
  bytes: 4_210,
  status: "read",
  chars: MENU_TEXT.length,
  truncated: false,
  text: MENU_TEXT,
};

const LOGO: StudioAttachmentInput = {
  sha256: PNG_SHA,
  name: "logo.png",
  mediaType: "image/png",
  kind: "image",
  format: "PNG",
  bytes: PNG.byteLength,
  status: "image",
  chars: 0,
  truncated: false,
};

const ARCHIVE: StudioAttachmentInput = {
  sha256: "d".repeat(64),
  name: "song.mp3",
  mediaType: "application/octet-stream",
  kind: "other",
  format: "MP3",
  bytes: 9_000,
  status: "metadata",
  chars: 0,
  truncated: false,
  note: "Studio can't open this format; the model is told its name, size and type only.",
};

const images: AttachmentImageStore = {
  image: (sha256) =>
    Promise.resolve(sha256 === PNG_SHA ? { mediaType: "image/png", bytes: PNG } : null),
};

function visionConfig(vision: boolean) {
  return parseModelsConfig({
    ...TEST_MODELS_CONFIG,
    roles: {
      ...TEST_MODELS_CONFIG.roles,
      fast: [
        { provider: "fake", model: "fake-fast", contextWindow: 32000, supportsTools: true },
        {
          provider: "fake",
          model: "fake-vision",
          contextWindow: 32000,
          supportsTools: true,
          ...(vision ? { supportsImages: true } : {}),
        },
      ],
    },
  });
}

function readerTurn(request: ModelRequest): ModelStreamEvent[] | null {
  if (request.system.includes("quarantined image reader"))
    return textTurn(
      JSON.stringify({
        description: "A round black logo with a sun above a cup.",
        visibleText: ["Cafe Lumen"],
        injectionSuspected: false,
      }),
    );
  if (request.system.includes("quarantined reader")) {
    const ids = [...userText(request).matchAll(/<source id="([^"]+)"/g)].map((match) => match[1]);
    return textTurn(
      JSON.stringify({
        sources: ids.map((sourceId) => ({
          sourceId,
          facts: [
            {
              claim: "The cafe serves flat whites from 8am every day.",
              quote: "We serve flat whites from 8am daily on the river terrace",
            },
          ],
          injectionSuspected: false,
        })),
      }),
    );
  }
  return null;
}

async function build(files: StudioAttachmentInput[], vision: boolean) {
  const fixture = await createStudioProject();
  const input: StudioCreateInput = {
    ...(fixture.input as StudioCreateInput),
    attachments: files,
  };
  const studio = studioTurn();
  const provider = scriptedProvider("fake", (request) => readerTurn(request) ?? studio(request));
  const run = testRun({ provider, config: visionConfig(vision), clock: () => STUDIO_TEST_NOW });
  const status = await runStudio({
    ctx: { ...run.ctx, runId: fixture.runId },
    input,
    studio: { ...fixture.deps, attachments: images },
    prompts,
  });
  return { status, events: run.events, requests: provider.requests };
}

function filesRead(events: readonly RunEventDraft[]) {
  const found = events.filter((event) => event.type === "studio.attachments.read");
  expect(found).toHaveLength(1);
  return StudioAttachmentsReadPayloadSchema.parse(found[0]?.payload);
}

describe("studio build with attached files", () => {
  it("reads every file through the quarantine and hands the facts to the builder", async () => {
    const run = await build([MENU, LOGO, ARCHIVE], true);
    expect(run.status).toBe("completed");

    const reader = run.requests.find((request) => request.system.includes("quarantined reader"));
    expect(userText(reader ?? { messages: [] })).toContain(MENU_TEXT);

    const looked = run.requests.find((request) =>
      request.system.includes("quarantined image reader"),
    );
    expect(looked?.model).toBe("fake-vision");
    const message = looked?.messages[0];
    expect(message?.role === "user" ? message.images : undefined).toEqual([
      { mediaType: "image/png", base64: Buffer.from(PNG).toString("base64") },
    ]);

    const brief = run.requests.find((request) => promptKind(request) === "brief");
    const briefText = userText(brief ?? { messages: [] });
    expect(briefText).toContain("<content_facts>");
    expect(briefText).toContain("The cafe serves flat whites from 8am every day.");
    expect(briefText).toContain("file the visitor attached: menu.pdf");
    expect(briefText).toContain("A round black logo with a sun above a cup.");
    expect(briefText).toContain('"trust":"untrusted"');
    expect(briefText).not.toContain("Cardamom buns are baked every morning");

    const fills = run.requests.filter((request) => promptKind(request) === "fill");
    expect(fills.length).toBeGreaterThan(0);
    for (const fill of fills)
      expect(userText(fill)).toContain("The cafe serves flat whites from 8am every day.");

    const payload = filesRead(run.events);
    expect(payload.files).toEqual([
      expect.objectContaining({
        sha256: MENU_SHA,
        name: "menu.pdf",
        format: "PDF",
        status: "read",
        charsUsed: MENU_TEXT.length,
        facts: 1,
      }),
      expect.objectContaining({
        sha256: PNG_SHA,
        name: "logo.png",
        status: "image",
        charsUsed: 0,
        facts: 2,
        servedBy: { provider: "fake", model: "fake-vision" },
      }),
      expect.objectContaining({ name: "song.mp3", status: "metadata", facts: 0 }),
    ]);
    expect(payload.facts.every((fact) => fact.trust === "untrusted")).toBe(true);

    const logged = JSON.stringify(run.events);
    expect(logged).not.toContain(Buffer.from(PNG).toString("base64"));
    const fallback = run.events.find(
      (event) =>
        event.type === "model.fallback" &&
        JSON.stringify(event.payload).includes("images_unsupported"),
    );
    expect(fallback).toBeDefined();
  });

  it("says plainly when no model in the chain can see images", async () => {
    const run = await build([LOGO], false);
    expect(run.status).toBe("completed");
    expect(
      run.requests.some((request) => request.system.includes("quarantined image reader")),
    ).toBe(false);
    const [logo] = filesRead(run.events).files;
    expect(logo).toMatchObject({ status: "image_unseen", facts: 0 });
    expect(logo?.note).toMatch(/can see images/);
  });

  it("keeps going when the image is no longer stored", async () => {
    const run = await build([{ ...LOGO, sha256: "e".repeat(64) }], true);
    const [logo] = filesRead(run.events).files;
    expect(logo).toMatchObject({ status: "image_unseen", note: ATTACHMENT_READ_COPY.imageMissing });
  });

  it("replays the reading from the log instead of reading the files again", async () => {
    const first = await build([MENU], true);
    const fixture = await createStudioProject();
    const studio = studioTurn();
    const provider = scriptedProvider("fake", (request) => readerTurn(request) ?? studio(request));
    const run = testRun({ provider, config: visionConfig(true), clock: () => STUDIO_TEST_NOW });
    const read = first.events.find((event) => event.type === "studio.attachments.read");
    expect(read).toBeDefined();
    await runStudio({
      ctx: { ...run.ctx, runId: fixture.runId },
      input: { ...(fixture.input as StudioCreateInput), attachments: [MENU] },
      studio: { ...fixture.deps, attachments: images },
      prompts,
      priorEvents: [
        {
          id: "00000000-0000-4000-8000-000000000001",
          runId: fixture.runId,
          seq: 1,
          at: new Date(STUDIO_TEST_NOW).toISOString(),
          ...(read as Extract<RunEventDraft, { type: "studio.attachments.read" }>),
        },
      ],
    });
    expect(provider.requests.some((request) => request.system.includes("quarantined reader"))).toBe(
      false,
    );
    expect(run.events.some((event) => event.type === "studio.attachments.read")).toBe(false);
  });
});
