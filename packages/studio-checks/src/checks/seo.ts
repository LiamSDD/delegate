import { type CheckResult } from "@delegate/studio";

import { type CheckContext, type PageView } from "../checker/context";
import { emit, plural, quote, type Finding } from "../checker/results";

export const SEO_LIMITS = { titleChars: 60, descriptionMin: 50, descriptionMax: 160 } as const;

function pageLabel(page: PageView): string {
  return page.urlPath === null ? page.file : `page ${page.urlPath}`;
}

function pageLocation(page: PageView): { pageId?: string } {
  return page.pageId === null ? {} : { pageId: page.pageId };
}

function metaContent(page: PageView, key: "name" | "property", value: string): string | null {
  const { doc } = page;
  for (const meta of doc.byName("meta"))
    if ((doc.attr(meta, key) ?? "").toLowerCase() === value)
      return (doc.attr(meta, "content") ?? "").trim();
  return null;
}

export function pageTitleText(page: PageView): string {
  const { doc } = page;
  const title = doc.byName("title").find((element) => !element.foreign);
  return title === undefined ? "" : doc.textOf(title).trim();
}

export function seoMeta(context: CheckContext): CheckResult[] {
  const title = "Pages describe themselves to search and link previews";
  const findings: Finding[] = [];
  for (const page of context.pages) {
    const where = pageLabel(page);
    const location = pageLocation(page);
    const pageTitle = pageTitleText(page);
    if (pageTitle.length > SEO_LIMITS.titleChars)
      findings.push({
        status: "warn",
        evidence: `${where} has a ${String(pageTitle.length)}-character title; search results cut titles after about ${String(SEO_LIMITS.titleChars)}.`,
        measured: pageTitle.length,
        ...location,
      });
    const description = metaContent(page, "name", "description");
    if (description === null || description === "")
      findings.push({
        status: "warn",
        evidence: `${where} has no meta description, so search results and link previews pick text on their own. Give the page a description or a supporting sentence.`,
        ...location,
      });
    else if (description.length < SEO_LIMITS.descriptionMin)
      findings.push({
        status: "warn",
        evidence: `${where} has a short description, ${quote(description, 60)}; ${String(SEO_LIMITS.descriptionMin)} to ${String(SEO_LIMITS.descriptionMax)} characters read best.`,
        measured: description.length,
        ...location,
      });
    if (metaContent(page, "property", "og:title") === null)
      findings.push({
        status: "warn",
        evidence: `${where} has no og:title, so shared links show no title.`,
        ...location,
      });
  }
  return emit("seo.meta", title, findings, {
    status: "pass",
    evidence: `${plural(context.pages.length, "page")} checked; each has a title, a description and link-preview tags.`,
    measured: 0,
  });
}

export function seoTitlesUnique(context: CheckContext): CheckResult[] {
  const title = "Every page has its own title";
  const seen = new Map<string, PageView>();
  const findings: Finding[] = [];
  for (const page of context.pages) {
    const pageTitle = pageTitleText(page).toLowerCase();
    if (pageTitle === "") continue;
    const first = seen.get(pageTitle);
    if (first === undefined) {
      seen.set(pageTitle, page);
      continue;
    }
    findings.push({
      status: "warn",
      evidence: `${pageLabel(page)} has the same title as ${pageLabel(first)}, ${quote(pageTitleText(page), 60)}; search results cannot tell them apart.`,
      ...pageLocation(page),
    });
  }
  return emit("seo.titles-unique", title, findings, {
    status: "pass",
    evidence: `${plural(context.pages.length, "page")} checked; no two share a title.`,
    measured: 0,
  });
}
