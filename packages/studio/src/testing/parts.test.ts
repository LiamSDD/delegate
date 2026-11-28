import { describe, expect, it } from "vitest";

import { STACKBLITZ_RUN_URL } from "../ship";
import {
  createFakeCompiler,
  createFakeExporter,
  createFakeKnowledge,
  createFakePreviewTokens,
  SAMPLE_PROJECT_ID,
  sampleSpec,
} from ".";

describe("remaining fakes", () => {
  it("chunks a project into one piece of text per block, for the assistant", () => {
    const chunks = createFakeKnowledge().chunks(sampleSpec());
    expect(chunks.map((chunk) => `${chunk.pageId}/${chunk.blockId}`)).toEqual([
      "home/hero",
      "home/contact",
    ]);
    expect(chunks[1]?.text).toContain("Send a request");
  });

  it("builds a StackBlitz form from the files and sends nothing itself", () => {
    const compiled = createFakeCompiler().compile(sampleSpec(), "export");
    if (!compiled.ok) throw new Error("the sample spec must compile");
    const exporter = createFakeExporter();
    const form = exporter.stackblitz(compiled.files, { title: "Paws", description: "Sample" });
    expect(form.action).toBe(STACKBLITZ_RUN_URL);
    expect(form.fields["project[files][index.html]"]).toContain("<!doctype html>");
    expect(form.fields["project[template]"]).toBe("html");
    const listing = JSON.parse(new TextDecoder().decode(exporter.zip(compiled.files, []))) as {
      path: string;
    }[];
    expect(listing.map((entry) => entry.path)).toEqual(
      compiled.manifest.files.map((file) => file.path).sort(),
    );
  });

  it("signs preview tokens that verify until they expire", () => {
    const tokens = createFakePreviewTokens();
    const now = new Date("2026-11-25T12:00:00Z");
    const claims = {
      v: 1 as const,
      projectId: SAMPLE_PROJECT_ID,
      versionId: SAMPLE_PROJECT_ID,
      workspaceId: SAMPLE_PROJECT_ID,
      userId: SAMPLE_PROJECT_ID,
      expiresAt: Math.floor(now.getTime() / 1_000) + 60,
    };
    const token = tokens.sign(claims);
    expect(tokens.verify(token, now)).toEqual(claims);
    expect(tokens.verify(token, new Date(now.getTime() + 61_000))).toBeNull();
  });
});
