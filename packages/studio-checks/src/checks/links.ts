import { parseStudioLink, type CheckResult } from "@delegate/studio";

import { type CheckContext, type PageView } from "../checker/context";
import { emit, plural, quote, type Finding } from "../checker/results";
import { type HtmlElement } from "../html/document";
import { classifyReference, resolveServedPath } from "../text/urls";

function idsOf(context: CheckContext, file: string): ReadonlySet<string> | null {
  const page = context.pages.find((candidate) => candidate.file === file);
  if (page === undefined) return null;
  const ids = new Set(page.doc.ids.keys());
  for (const element of page.doc.elements) {
    const name = page.doc.attr(element, "name");
    if (element.name === "a" && name !== null) ids.add(name);
  }
  return ids;
}

function anchorTargets(context: CheckContext): Map<string, ReadonlySet<string>> {
  const cache = new Map<string, ReadonlySet<string>>();
  for (const page of context.pages) {
    const ids = idsOf(context, page.file);
    if (ids !== null) cache.set(page.file, ids);
  }
  return cache;
}

const SPECIAL_FRAGMENTS: ReadonlySet<string> = new Set(["top", ""]);

export function linksInternal(context: CheckContext): CheckResult[] {
  const title = "Links inside the site lead somewhere";
  const findings: Finding[] = [];
  const targets = anchorTargets(context);
  let checked = 0;
  const check = (page: PageView, element: HtmlElement, value: string, label: string) => {
    const reference = classifyReference(value, page.file);
    const location = context.locate(page, element);
    const here = context.describe(location);
    if (reference.kind === "fragment") {
      checked += 1;
      if (reference.id === "")
        findings.push({
          status: "warn",
          evidence: `${here}, ${label} points at "#", which goes nowhere.`,
          ...location,
        });
      else if (
        !SPECIAL_FRAGMENTS.has(reference.id) &&
        targets.get(page.file)?.has(reference.id) !== true
      )
        findings.push({
          status: "fail",
          evidence: `${here}, ${label} jumps to #${reference.id}, which is not on this page.`,
          ...location,
          measured: `#${reference.id}`,
        });
      return;
    }
    if (reference.kind === "root-absolute") {
      checked += 1;
      findings.push({
        status: "fail",
        evidence: `${here}, ${label} ${quote(value, 60)} starts with /, which breaks once the site is previewed, shared or hosted under a folder.`,
        ...location,
      });
      return;
    }
    if (reference.kind === "malformed") {
      checked += 1;
      findings.push({
        status: "fail",
        evidence: `${here}, ${label} ${quote(value, 60)} is not a valid address.`,
        ...location,
      });
      return;
    }
    if (reference.kind !== "internal") return;
    checked += 1;
    const resolved = resolveServedPath(reference.path, context.servedPaths);
    if (resolved === null) {
      findings.push({
        status: "fail",
        evidence: `${here}, ${label} ${quote(value, 60)} leads to a page that does not exist.`,
        ...location,
        measured: reference.path || "/",
      });
      return;
    }
    if (reference.fragment !== null && !SPECIAL_FRAGMENTS.has(reference.fragment)) {
      const ids = targets.get(resolved);
      if (ids !== undefined && !ids.has(reference.fragment))
        findings.push({
          status: "fail",
          evidence: `${here}, ${label} ${quote(value, 60)} jumps to a section that is not on that page.`,
          ...location,
        });
    }
  };
  for (const page of context.pages) {
    const scan = page.scan;
    for (const link of scan.navigations) check(page, link.element, link.value, "a link");
    for (const resource of scan.resources)
      check(page, resource.element, resource.value, `a <${resource.element.name}> reference`);
    for (const action of scan.formActions) check(page, action.element, action.value, "a form");
  }
  const pageIds = new Set(context.spec.pages.map((page) => page.id));
  for (const text of context.slotTexts) {
    if (text.kind !== "link") continue;
    const parsed = parseStudioLink(text.text);
    if (!parsed.ok) continue;
    const location = { pageId: text.pageId, blockId: text.blockId };
    const block = (id: string) =>
      context.spec.pages
        .find((page) => page.id === text.pageId)
        ?.blocks.some((candidate) => candidate.id === id) === true;
    if (parsed.link.kind === "anchor") {
      checked += 1;
      if (!block(parsed.link.anchor))
        findings.push({
          status: "fail",
          evidence: `${context.describe(location)}, ${text.label.toLowerCase()} jumps to #${parsed.link.anchor}, but no block on ${context.pagePath(text.pageId)} has that name.`,
          ...location,
          slot: text.slot,
          fixable: false,
        });
    }
    if (parsed.link.kind === "page") {
      checked += 1;
      const target = parsed.link.pageId;
      const anchor = parsed.link.anchor;
      if (!pageIds.has(target))
        findings.push({
          status: "fail",
          evidence: `${context.describe(location)}, ${text.label.toLowerCase()} links to a page that does not exist (${target}).`,
          ...location,
          slot: text.slot,
        });
      else if (
        anchor !== undefined &&
        context.spec.pages
          .find((page) => page.id === target)
          ?.blocks.some((candidate) => candidate.id === anchor) !== true
      )
        findings.push({
          status: "fail",
          evidence: `${context.describe(location)}, ${text.label.toLowerCase()} jumps to #${anchor} on ${context.pagePath(target)}, which has no such block.`,
          ...location,
          slot: text.slot,
        });
    }
  }
  return emit("links.internal", title, findings, {
    status: "pass",
    evidence: `${plural(checked, "internal link or file reference")} checked; every one leads to a page, section or file that exists.`,
    measured: checked,
  });
}

export function linksAllowed(context: CheckContext): CheckResult[] {
  const title = "Outside links are allowed kinds";
  const findings: Finding[] = [];
  const hosts = new Set<string>();
  let checked = 0;
  for (const page of context.pages) {
    const scan = page.scan;
    for (const link of scan.navigations) {
      const reference = classifyReference(link.value, page.file);
      if (
        reference.kind === "internal" ||
        reference.kind === "fragment" ||
        reference.kind === "root-absolute" ||
        reference.kind === "empty" ||
        reference.kind === "malformed"
      )
        continue;
      checked += 1;
      const location = context.locate(page, link.element);
      const parsed = parseStudioLink(link.value);
      if (!parsed.ok) {
        findings.push({
          status: "fail",
          evidence: `${context.describe(location)}, the link ${quote(link.value, 70)} is not allowed (${parsed.reason.replace(/_/g, " ")}). Links may be https, mailto or tel.`,
          ...location,
          measured: parsed.reason,
        });
        continue;
      }
      if (parsed.link.kind === "external") {
        hosts.add(parsed.link.host);
        const target = (page.doc.attr(link.element, "target") ?? "").toLowerCase();
        const rel = (page.doc.attr(link.element, "rel") ?? "").toLowerCase();
        if (target === "_blank" && !/\bnoopener\b|\bnoreferrer\b/.test(rel))
          findings.push({
            status: "warn",
            evidence: `${context.describe(location)}, the link to ${parsed.link.host} opens a new tab without rel="noopener".`,
            ...location,
          });
      }
    }
  }
  for (const text of context.slotTexts) {
    if (text.kind !== "link") continue;
    checked += 1;
    const parsed = parseStudioLink(text.text);
    const location = { pageId: text.pageId, blockId: text.blockId };
    if (!parsed.ok)
      findings.push({
        status: "fail",
        evidence: `${context.describe(location)}, ${text.label.toLowerCase()} is ${quote(text.text, 60)}, which is not allowed (${parsed.reason.replace(/_/g, " ")}).`,
        ...location,
        slot: text.slot,
        fixable: context.refillable(location, text.slot),
      });
    else if (parsed.link.kind === "external") hosts.add(parsed.link.host);
  }
  return emit("links.allowed", title, findings, {
    status: "pass",
    evidence:
      hosts.size === 0
        ? `${plural(checked, "link")} checked; none leaves the site.`
        : `${plural(checked, "link")} checked; outside links go to ${[...hosts].sort().slice(0, 6).join(", ")}${hosts.size > 6 ? ` and ${String(hosts.size - 6)} more` : ""} over https.`,
    measured: hosts.size,
  });
}
