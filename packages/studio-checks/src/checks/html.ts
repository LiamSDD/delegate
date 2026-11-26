import { type CheckResult } from "@delegate/studio";

import { type CheckContext, type PageView } from "../checker/context";
import { emit, plural, quote, type Finding } from "../checker/results";

function pageLabel(page: PageView): string {
  return page.urlPath === null ? page.file : `page ${page.urlPath}`;
}

function pageLocation(page: PageView): { pageId?: string } {
  return page.pageId === null ? {} : { pageId: page.pageId };
}

export function htmlWellformed(context: CheckContext): CheckResult[] {
  const title = "Every page is well-formed HTML";
  const findings: Finding[] = [];
  for (const page of context.pages) {
    const { doc } = page;
    const where = pageLabel(page);
    const firstMeaningful = doc.tokens.find(
      (token) => !(token.kind === "text" && token.text.trim() === "") && token.kind !== "comment",
    );
    if (firstMeaningful?.kind !== "doctype" || !/^doctype\s+html\s*$/i.test(firstMeaningful.text))
      findings.push({
        status: "fail",
        evidence: `${where} does not start with <!doctype html>.`,
        ...pageLocation(page),
      });
    const html = doc.byName("html");
    const root = html[0];
    if (html.length !== 1 || root === undefined)
      findings.push({
        status: "fail",
        evidence: `${where} has ${String(html.length)} <html> elements; it needs one.`,
        ...pageLocation(page),
      });
    else if ((doc.attr(root, "lang") ?? "").trim() === "")
      findings.push({
        status: "fail",
        evidence: `${where} does not say which language it is in (<html lang>).`,
        ...pageLocation(page),
      });
    if (doc.byName("head").length !== 1 || doc.byName("body").length !== 1)
      findings.push({
        status: "fail",
        evidence: `${where} needs exactly one <head> and one <body>.`,
        ...pageLocation(page),
      });
    const titles = doc.byName("title").filter((element) => !element.foreign);
    const pageTitle = titles[0];
    if (titles.length !== 1 || pageTitle === undefined || doc.textOf(pageTitle) === "")
      findings.push({
        status: "fail",
        evidence: `${where} needs one non-empty <title>.`,
        ...pageLocation(page),
      });
    const charset = doc
      .byName("meta")
      .some((meta) => (doc.attr(meta, "charset") ?? "").toLowerCase() === "utf-8");
    if (!charset)
      findings.push({
        status: "fail",
        evidence: `${where} does not declare <meta charset="utf-8">.`,
        ...pageLocation(page),
      });
    for (const error of doc.errors.slice(0, 6)) {
      const element = doc.elements.find((candidate) => candidate.start >= error.offset);
      findings.push({
        status: "fail",
        evidence: `${where}: ${error.message}.`,
        ...context.locate(page, element),
        measured: error.offset,
      });
    }
    if (doc.errors.length > 6)
      findings.push({
        status: "fail",
        evidence: `${where} has ${String(doc.errors.length - 6)} more markup errors.`,
        ...pageLocation(page),
        measured: doc.errors.length,
      });
    for (const id of doc.duplicateIds.slice(0, 4))
      findings.push({
        status: "fail",
        evidence: `${where} uses the id ${quote(id, 40)} more than once, so links to it are ambiguous.`,
        ...pageLocation(page),
      });
  }
  if (context.pages.length === 0)
    findings.push({ status: "fail", evidence: "The output has no HTML pages." });
  return emit("html.wellformed", title, findings, {
    status: "pass",
    evidence: `${plural(context.pages.length, "page")} parsed with no markup errors: doctype, language, title and character set are declared and every element is closed.`,
    measured: 0,
  });
}

export function htmlHeadings(context: CheckContext): CheckResult[] {
  const title = "Headings go in order";
  const findings: Finding[] = [];
  let headings = 0;
  for (const page of context.pages) {
    const { doc } = page;
    const where = pageLabel(page);
    let previous = 0;
    let topLevel = 0;
    const headingElements = ["h1", "h2", "h3", "h4", "h5", "h6"]
      .flatMap((name) => doc.byName(name))
      .sort((a, b) => a.index - b.index);
    for (const element of headingElements) {
      if (element.name.length !== 2 || element.name.charCodeAt(0) !== 0x68) continue;
      const level = element.name.charCodeAt(1) - 0x30;
      if (level < 1 || level > 6) continue;
      headings += 1;
      const text = doc.textOf(element, { withAlt: true });
      const location = context.locate(page, element);
      if (text === "")
        findings.push({
          status: "fail",
          evidence: `${context.describe(location)}, an <h${String(level)}> heading is empty, so screen readers announce nothing.`,
          ...location,
          fixable: context.refillable(location),
        });
      if (level === 1) topLevel += 1;
      if (previous === 0 ? level > 2 : level > previous + 1)
        findings.push({
          status: "fail",
          evidence: `${context.describe(location)}, ${quote(text || `h${String(level)}`, 50)} jumps from ${previous === 0 ? "the top of the page" : `an h${String(previous)}`} to an h${String(level)}.`,
          ...location,
          measured: `h${String(previous)} to h${String(level)}`,
        });
      previous = level;
    }
    if (topLevel > 1)
      findings.push({
        status: "fail",
        evidence: `${where} has ${String(topLevel)} top-level headings (h1); a page should have one.`,
        ...pageLocation(page),
        measured: topLevel,
      });
    if (topLevel === 0)
      findings.push({
        status: "warn",
        evidence: `${where} has no top-level heading (h1); search engines and screen readers use it as the page's name.`,
        ...pageLocation(page),
        measured: 0,
      });
  }
  return emit("html.headings", title, findings, {
    status: "pass",
    evidence: `${plural(headings, "heading")} across ${plural(context.pages.length, "page")}: one h1 per page and no skipped levels.`,
    measured: headings,
  });
}

const REGION_ELEMENTS: ReadonlySet<string> = new Set([
  "main",
  "header",
  "footer",
  "nav",
  "script",
  "noscript",
  "template",
  "aside",
  "dialog",
]);

export function htmlLandmarks(context: CheckContext): CheckResult[] {
  const title = "Pages have a main region";
  const findings: Finding[] = [];
  for (const page of context.pages) {
    const { doc } = page;
    const where = pageLabel(page);
    const mains = [
      ...doc.byName("main"),
      ...page.scan.roles.filter(
        (element) => element.name !== "main" && doc.attr(element, "role") === "main",
      ),
    ];
    if (mains.length === 0)
      findings.push({
        status: "fail",
        evidence: `${where} has no <main> region, so keyboard and screen reader users cannot skip to the content.`,
        ...pageLocation(page),
      });
    if (mains.length > 1)
      findings.push({
        status: "fail",
        evidence: `${where} has ${String(mains.length)} <main> regions; it needs exactly one.`,
        ...pageLocation(page),
        measured: mains.length,
      });
    for (const name of ["nav", "header", "footer", "aside"]) {
      const regions = doc
        .byName(name)
        .filter((element) => doc.ancestor(element, new Set(["article", "section"])) === null);
      if (regions.length < 2) continue;
      const unlabelled = regions.filter(
        (element) =>
          (doc.attr(element, "aria-label") ?? doc.attr(element, "aria-labelledby") ?? "").trim() ===
          "",
      );
      if (unlabelled.length > 0)
        findings.push({
          status: "warn",
          evidence: `${where} has ${String(regions.length)} <${name}> regions without names to tell them apart (aria-label).`,
          ...pageLocation(page),
          measured: regions.length,
        });
    }
    const body = doc.byName("body")[0];
    if (body !== undefined && mains[0] !== undefined) {
      const outside = doc
        .children(body)
        .filter(
          (element) =>
            !REGION_ELEMENTS.has(element.name) &&
            doc.attr(element, "role") === null &&
            doc.textOf(element) !== "",
        );
      if (outside.length > 0)
        findings.push({
          status: "warn",
          evidence: `${where} has content outside any region (${outside
            .slice(0, 3)
            .map((element) => `<${element.name}>`)
            .join(", ")}).`,
          ...pageLocation(page),
          measured: outside.length,
        });
    }
  }
  return emit("html.landmarks", title, findings, {
    status: "pass",
    evidence: `${context.pages.length === 1 ? "The page has" : `All ${String(context.pages.length)} pages have`} one main region, and repeated regions are named.`,
    measured: context.pages.length,
  });
}
