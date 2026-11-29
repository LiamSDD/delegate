import { STUDIO_COPY, type ProjectView, type VersionView } from "@delegate/studio";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { ShipRunView } from "@/lib/studio-ship/run-view";

import { ShipPanel, SHIP_PANEL_COPY } from "./ship-panel";
import { ShipRunCard } from "./ship-run-card";
import { SharedShell } from "./shared-shell";

const PROJECT = "11111111-1111-4111-8111-111111111111";
const VERSION = "44444444-4444-4444-8444-444444444444";
const SLUG = "Ab3_Ab3_Ab3_Ab3_Ab3_Ab";

function project(login: string | null, publications: ProjectView["publications"] = []) {
  return {
    project: { id: PROJECT, name: "Paws of Leeds" },
    allowance: {
      tier: login === null ? "guest" : "connected",
      projects: { used: 1, limit: 3 },
      storageFull: false,
      canPublish: login !== null,
      githubLogin: login,
    },
    publications,
  } as unknown as ProjectView;
}

const version = {
  version: { id: VERSION, number: 1, status: "checked", outputHash: "b".repeat(64) },
} as unknown as VersionView;

describe("Ship tab", () => {
  it("offers the same public link to every visitor, connected or not, under one rule", () => {
    for (const login of [null, "octocat"]) {
      const html = renderToString(
        <ShipPanel
          project={project(login)}
          version={version}
          sharing
          pullRequests={false}
          publicLinks
        />,
      );
      expect(html).toContain(">Public link<");
      expect(html).not.toMatch(/\bguests?\b|\bdemo\b/i);
      expect(html).not.toContain(">Share link<");
      expect(html).not.toContain(STUDIO_COPY.shareNeedsGithub);
      expect(html).not.toContain("Earlier share links");
    }
  });

  it("keeps earlier GitHub share links manageable once public links are on", () => {
    const html = renderToString(
      <ShipPanel
        project={project("octocat", [
          {
            id: "33333333-3333-4333-8333-000000000002",
            projectId: PROJECT,
            versionId: VERSION,
            slug: SLUG,
            status: "live",
            specHash: "a".repeat(64),
            outputHash: "b".repeat(64),
            kitVersion: "1.0.0",
            runId: "66666666-6666-4666-8666-000000000002",
            publishedByGithubLogin: "octocat",
            reports: 0,
            createdAt: new Date().toISOString(),
            expiresAt: new Date(Date.now() + 3 * 86_400_000).toISOString(),
            suspendedReason: null,
          },
        ])}
        version={version}
        sharing
        pullRequests={false}
        publicLinks
      />,
    );
    expect(html).toContain("Earlier share links");
    expect(html).toContain(`/s/${SLUG}`);
    expect(html).toContain("Revoke");
    expect(html).not.toContain("Review and share");
  });

  it("offers download and StackBlitz to everyone, and says a share link on this site needs GitHub", () => {
    const html = renderToString(
      <ShipPanel project={project(null)} version={version} sharing pullRequests />,
    );
    expect(html).toContain("Download zip");
    expect(html).toContain("Open in StackBlitz");
    expect(html).toContain(SHIP_PANEL_COPY.stackblitz.replace("'", "&#x27;"));
    expect(html).toContain(STUDIO_COPY.shareNeedsGithub);
    expect(html).toContain("Connect GitHub");
    expect(html).toContain('href="/settings/connections"');
    expect(html).not.toContain("Review and share");
  });

  it("lets a connected author pick an expiry and states that reports take links down", () => {
    const html = renderToString(
      <ShipPanel
        project={project("octocat", [
          {
            id: "33333333-3333-4333-8333-000000000001",
            projectId: PROJECT,
            versionId: VERSION,
            slug: SLUG,
            status: "live",
            specHash: "a".repeat(64),
            outputHash: "b".repeat(64),
            kitVersion: "1.0.0",
            runId: "66666666-6666-4666-8666-000000000001",
            publishedByGithubLogin: "octocat",
            reports: 2,
            createdAt: new Date().toISOString(),
            expiresAt: new Date(Date.now() + 3 * 86_400_000).toISOString(),
            suspendedReason: null,
          },
        ])}
        version={version}
        sharing
        pullRequests
      />,
    );
    expect(html).toContain("Review and share");
    expect(html).toContain("Expires after");
    expect(html).toContain(STUDIO_COPY.shareReports.replace("'", "&#x27;"));
    expect(html).toContain(`/s/${SLUG}`);
    expect(html).toContain("2 reports");
    expect(html).toContain("Revoke");
    expect(html).toContain("Directory (never .github)");
  });

  it("hides share links and pull requests while their switches are off", () => {
    const html = renderToString(
      <ShipPanel
        project={project("octocat")}
        version={version}
        sharing={false}
        pullRequests={false}
      />,
    );
    expect(html).toContain("Download zip");
    expect(html).not.toContain("Share link");
    expect(html).not.toContain("Pull request");
  });
});

describe("ship run card", () => {
  const allowed: NonNullable<ShipRunView["verdict"]> = {
    allowed: true,
    integrity: null,
    checks: { gate: "pass", summary: { passed: 12, failed: 0, warned: 1, skipped: 0 } },
    findings: [],
    outboundHosts: [],
    files: 4,
    bytes: 4_200,
    kitVersion: "1.0.0",
    kitUpdated: false,
  };

  const waiting: ShipRunView = {
    runId: "66666666-6666-4666-8666-000000000001",
    target: "share",
    projectId: PROJECT,
    versionId: VERSION,
    state: "awaiting_approval",
    request: {
      approvalId: "ship_x",
      target: "share",
      projectId: PROJECT,
      versionId: VERSION,
      specHash: "a".repeat(64),
      outputHash: "b".repeat(64),
      kitVersion: "1.0.0",
      title: 'Share "Paws of Leeds" version 1 as an unlisted link',
      reason: STUDIO_COPY.shareIsConsent,
      files: 4,
      bytes: 4_200,
      verdictArtifactId: "v",
      expiresAt: "2026-12-03T10:00:00.000Z",
    },
    verdict: allowed,
    result: null,
    error: null,
    consent: STUDIO_COPY.shareIsConsent,
  };

  it("shows the exact hashes, the expiry and the consent copy before anything is published", () => {
    const html = renderToString(
      <ShipRunCard
        view={waiting}
        busy={false}
        origin="https://delegate.example"
        onDecide={() => undefined}
      />,
    );
    expect(html).toContain("Approve and publish");
    expect(html).toContain("Do not ship");
    expect(html).toContain("a".repeat(12));
    expect(html).toContain("b".repeat(12));
    expect(html).toContain("3 Dec 2026");
    expect(html).toContain(STUDIO_COPY.shareIsConsent);
  });

  it("names the blocking findings instead of offering an approval", () => {
    const html = renderToString(
      <ShipRunCard
        view={{
          ...waiting,
          state: "blocked",
          request: null,
          verdict: {
            ...allowed,
            allowed: false,
            findings: [
              {
                rule: "credential-field",
                severity: "block",
                detail: "A field asks for a password",
                source: "code",
              },
            ],
          },
        }}
        busy={false}
        origin=""
        onDecide={() => undefined}
      />,
    );
    expect(html).toContain("Asks for a password");
    expect(html).not.toContain("Approve and publish");
  });
});

describe("shared page shell", () => {
  it("puts the bar with the banner, the author, the expiry and Report before the frame, outside it", () => {
    const html = renderToString(
      <SharedShell
        bundle={{
          slug: SLUG,
          basePath: `/api/studio/content/${SLUG}/`,
          entry: "index.html",
          pages: [{ pageId: "home", path: "/", file: "index.html", title: "Home" }],
          outputHash: "b".repeat(64),
          kitVersion: "1.0.0",
          expiresAt: new Date(Date.now() + 3 * 86_400_000).toISOString(),
        }}
        author="octocat"
        expiresAt={new Date(Date.now() + 3 * 86_400_000).toISOString()}
      />,
    );
    const bar = html.indexOf('data-testid="shared-bar"');
    const frame = html.indexOf("<iframe");
    expect(bar).toBeGreaterThanOrEqual(0);
    expect(html).toContain(STUDIO_COPY.hostedBanner);
    expect(html).toContain("@octocat");
    expect(html).toContain("Report");
    expect(html).toMatch(/Expires in \d+ (days|hours)/);
    if (frame >= 0) expect(frame).toBeGreaterThan(bar);
  });
});
