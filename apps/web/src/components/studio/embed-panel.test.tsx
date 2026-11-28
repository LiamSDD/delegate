import { EMBED_COPY, type ProjectView, type VersionView } from "@delegate/studio";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { EmbedView } from "@/server/studio/embeds";

import { ShipPanel } from "../studio-ship/ship-panel";
import {
  EMBED_PANEL_COPY,
  EmbedPanel,
  EmbedRow,
  embedStatusLine,
  embedUpdateLine,
  parseOriginDraft,
} from "./embed-panel";

const PROJECT = "11111111-1111-4111-8111-111111111111";
const VERSION = "44444444-4444-4444-8444-444444444444";
const EMBED = "55555555-5555-4555-8555-555555555555";
const RUN = "66666666-6666-4666-8666-666666666666";
const NEXT = "88888888-8888-4888-8888-888888888888";
const SNIPPET = `<script src="https://embed.example/embed.js" data-embed="${EMBED}" async></script>`;

function markup(node: Parameters<typeof renderToString>[0]): string {
  return renderToString(node).replace(/<!-- -->/g, "");
}

function view(overrides: Partial<EmbedView> = {}, embed: Partial<EmbedView["embed"]> = {}) {
  const base: EmbedView = {
    embed: {
      id: EMBED,
      projectId: PROJECT,
      workspaceId: "77777777-7777-4777-8777-777777777777",
      kind: "static",
      versionId: VERSION,
      deploymentUrl: null,
      origins: ["https://shop.example.com"],
      status: "pending",
      outputHash: null,
      createdBy: "guest",
      createdAt: "2026-11-28T10:00:00.000Z",
      updatedAt: "2026-11-28T10:00:00.000Z",
      ...embed,
    },
    status: embed.status ?? "pending",
    snippet: SNIPPET,
    url: null,
    activation: null,
  };
  return { ...base, ...overrides };
}

const project = {
  project: { id: PROJECT, name: "Paws of Leeds" },
  allowance: {
    tier: "guest",
    projects: { used: 1, limit: 3 },
    storageFull: false,
    canPublish: false,
    githubLogin: null,
  },
  publications: [],
} as unknown as ProjectView;

const version = {
  version: { id: VERSION, number: 1, status: "checked", outputHash: "b".repeat(64) },
} as unknown as VersionView;

describe("the Embed section of the Ship tab", () => {
  it("is absent while STUDIO.embeds is off and present when it is on", () => {
    const off = markup(<ShipPanel project={project} version={version} sharing pullRequests />);
    expect(off).not.toContain(EMBED_PANEL_COPY.title);
    const on = markup(
      <ShipPanel project={project} version={version} sharing pullRequests embeds />,
    );
    expect(on).toContain(EMBED_PANEL_COPY.title);
    expect(on).toContain(EMBED_PANEL_COPY.originsLabel);
  });

  it("says Use https under the field for http://a.com and disables Create", () => {
    const html = markup(
      <EmbedPanel
        projectId={PROJECT}
        versionId={VERSION}
        kind="static"
        initialDraft="http://a.com"
      />,
    );
    expect(html).toContain("Use https");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>[^<]*Create embed/);
    const fine = markup(
      <EmbedPanel
        projectId={PROJECT}
        versionId={VERSION}
        kind="static"
        initialDraft="https://a.com"
      />,
    );
    expect(fine).not.toContain("Use https");
    expect(fine).not.toMatch(/<button[^>]*disabled=""[^>]*>[^<]*Create embed/);
  });

  it("validates each line with the embed origin rules", () => {
    expect(parseOriginDraft("HTTPS://Shop.Example.com/\n\nhttps://blog.example.com")).toEqual({
      origins: ["https://shop.example.com", "https://blog.example.com"],
      problems: [],
    });
    const parsed = parseOriginDraft(
      "http://a.com\nhttps://*.a.com\nhttps://a.com/path\nhttps://b.com\nhttps://b.com",
    );
    expect(parsed.problems.map((problem) => [problem.line, problem.message])).toEqual([
      [1, "Use https"],
      [2, "No wildcards: list each site"],
      [3, "Only the site, without a path"],
      [5, "Listed twice"],
    ]);
    const many = Array.from({ length: 11 }, (_, index) => `https://s${String(index)}.example`);
    expect(parseOriginDraft(many.join("\n")).problems.at(-1)?.message).toBe(
      EMBED_PANEL_COPY.tooMany,
    );
  });

  it("shows the snippet in a read-only code block with a copy button", () => {
    const html = markup(
      <EmbedRow view={view()} busy={false} onRevoke={() => undefined} onDecide={() => undefined} />,
    );
    expect(html).toMatch(/<pre[^>]*aria-label="Embed snippet"[^>]*><code>/);
    expect(html).toContain("&lt;script src=&quot;https://embed.example/embed.js&quot;");
    expect(html).toContain(EMBED_PANEL_COPY.copy);
    expect(html).toContain("Revoke");
  });

  it("asks for the owner's approval of the scanned files with a link to it", () => {
    const pending = view({
      activation: {
        runId: RUN,
        versionId: VERSION,
        state: "awaiting_approval",
        scan: null,
        error: null,
        approval: {
          summary: "Activate embed",
          consent: EMBED_COPY.consent,
          publicOrigin: "https://embed.example",
          origins: ["https://shop.example.com"],
          versionId: VERSION,
          outputHash: "c".repeat(64),
          files: 2,
          bytes: 2048,
          paths: ["assets/app.js", "index.html"],
        },
      },
    });
    expect(embedStatusLine(pending)).toBe(EMBED_PANEL_COPY.waiting);
    const html = markup(
      <EmbedRow
        view={pending}
        busy={false}
        onRevoke={() => undefined}
        onDecide={() => undefined}
      />,
    );
    expect(html).toContain(EMBED_PANEL_COPY.waiting);
    expect(html).toContain(`href="#embed-approval-${EMBED}"`);
    expect(html).toContain(`id="embed-approval-${EMBED}"`);
    expect(html).toContain("assets/app.js");
    expect(html).toContain(EMBED_COPY.consent);
    expect(html).toContain("Approve these files");
  });

  it("shows a revoked embed as removed, without its snippet or a revoke button", () => {
    const revoked = view({}, { status: "revoked" });
    expect(embedStatusLine(revoked)).toBe(EMBED_COPY.revoked);
    const html = markup(
      <EmbedRow
        view={revoked}
        busy={false}
        onRevoke={() => undefined}
        onDecide={() => undefined}
      />,
    );
    expect(html).toContain("This embed was removed by its owner");
    expect(html).not.toContain(EMBED_PANEL_COPY.copy);
    expect(html).not.toContain(">Revoke<");
  });

  it("offers to update a live static embed to the version open in the workbench", () => {
    const active = view({}, { status: "active", outputHash: "a".repeat(64) });
    const html = markup(
      <EmbedRow
        view={active}
        busy={false}
        updateTo={NEXT}
        onRevoke={() => undefined}
        onDecide={() => undefined}
        onUpdate={() => undefined}
      />,
    );
    expect(html).toContain(EMBED_PANEL_COPY.update);
    for (const hidden of [
      view({}, { status: "active", versionId: NEXT }),
      view({}, { status: "revoked" }),
      view({}, { kind: "deployment", versionId: null, deploymentUrl: "https://app.example.com" }),
    ])
      expect(
        markup(
          <EmbedRow
            view={hidden}
            busy={false}
            updateTo={NEXT}
            onRevoke={() => undefined}
            onDecide={() => undefined}
            onUpdate={() => undefined}
          />,
        ),
      ).not.toContain(EMBED_PANEL_COPY.update);
  });

  it("keeps a live embed live while an update is checked, and says how the update went", () => {
    const updating = (state: "scanning" | "awaiting_approval" | "blocked") =>
      view(
        {
          activation: {
            runId: RUN,
            versionId: NEXT,
            state,
            scan: null,
            error: null,
            approval: null,
          },
        },
        { status: "active", outputHash: "a".repeat(64) },
      );
    expect(embedStatusLine(updating("scanning"))).toBe(EMBED_PANEL_COPY.active);
    expect(embedUpdateLine(updating("scanning"))).toBe(
      `${EMBED_PANEL_COPY.updatePrefix} ${EMBED_PANEL_COPY.scanning}`,
    );
    expect(embedUpdateLine(updating("blocked"))).toBe(
      `${EMBED_PANEL_COPY.updatePrefix} ${EMBED_COPY.scanBlocked}`,
    );
    const busy = markup(
      <EmbedRow
        view={updating("scanning")}
        busy={false}
        updateTo={RUN}
        onRevoke={() => undefined}
        onDecide={() => undefined}
        onUpdate={() => undefined}
      />,
    );
    expect(busy).toContain(EMBED_PANEL_COPY.scanning);
    expect(busy).not.toContain(EMBED_PANEL_COPY.update);
    expect(embedUpdateLine(view({}, { status: "active" }))).toBeNull();
  });

  it("never calls an embed live before it is active", () => {
    expect(embedStatusLine(view())).not.toContain("Live");
    const active = view({ url: "https://embed.example/e/x/" }, { status: "active" });
    expect(embedStatusLine(active)).toBe(EMBED_PANEL_COPY.active);
  });
});
