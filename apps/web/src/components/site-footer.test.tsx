import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { COMMANDS } from "@/lib/commands";
import { docsRegistry } from "@/lib/docs/registry";
import { WEBHOOK_USER_AGENT } from "@/server/webhooks/dispatch";

import { RoadmapRail } from "./roadmap-rail";
import { FOOTER_LINKS, SiteFooter } from "./site-footer";
import { TrustStrip } from "./trust-strip";

const registry = docsRegistry();

function docsHrefs(html: string): string[] {
  return [...html.matchAll(/href="(\/docs[^"]*)"/g)].map((match) => match[1] ?? "");
}

function isDocsPage(href: string): boolean {
  const [path = ""] = href.split("#");
  const slug = path
    .replace(/^\/docs\/?/, "")
    .split("/")
    .filter(Boolean);
  return registry.bySlug(slug) !== undefined;
}

describe("links to the private repository are gone", () => {
  it("the footer has no GitHub link and points Docs, Architecture and Security at the in-app docs", () => {
    const html = renderToStaticMarkup(<SiteFooter />);
    expect(html).not.toContain("github.com");
    expect(html).not.toContain(">GitHub<");
    expect(html).not.toContain("_blank");
    expect(FOOTER_LINKS.map((link) => [link.label, link.href])).toEqual([
      ["Docs", "/docs"],
      ["Architecture", "/docs/architecture"],
      ["Security", "/docs/trust/security"],
    ]);
    expect(FOOTER_LINKS.every((link) => isDocsPage(link.href))).toBe(true);
  });

  it("the trust strip links each claim to a docs page that exists", () => {
    const html = renderToStaticMarkup(<TrustStrip />);
    expect(html).not.toContain("github.com");
    const hrefs = docsHrefs(html);
    expect(hrefs).toHaveLength(4);
    expect(hrefs.filter((href) => !isDocsPage(href))).toEqual([]);
  });

  it("the roadmap rail no longer links to SPEC.md on GitHub", () => {
    expect(renderToStaticMarkup(<RoadmapRail target="M4" />)).not.toContain("github.com");
  });

  it("the command palette opens the in-app docs", () => {
    const docs = COMMANDS.find((command) => command.id === "open-docs");
    expect(docs?.href).toBe("/docs");
    expect(docs?.keywords).not.toContain("github");
  });

  it("webhooks name the live site, not the repository", () => {
    expect(WEBHOOK_USER_AGENT).toBe("Delegate-Webhooks/1.0 (+https://trydelegate.app)");
  });
});
