import {
  BROWSER_CHECK_IDS,
  CHECK_IDS,
  gateOf,
  parseStudioLink,
  PublishVerdictSchema,
  servedFiles,
  verdictAllows,
  VerificationReportSchema,
  type KitCatalogue,
  type ProjectFile,
  type ProjectManifest,
  type ProjectSpec,
  type PublishFinding,
  type PublishGate,
  type PublishRule,
  type PublishVerdict,
  type VerificationReport,
} from "@delegate/studio";
import { outputHash, sha256Hex, specHash } from "@delegate/studio/node";

import {
  createCheckContext,
  fileText,
  type CheckContext,
  type Location,
  type PageView,
} from "../checker/context";
import { clip } from "../checker/results";
import { type HtmlElement } from "../html/document";
import { outputSensitiveFields, specSensitiveFields, FIELD_KIND_WORDS } from "../scan/fields";
import { isHidingStyle, parsedCounts, rawDangerousCounts, scanCss } from "../scan/output";
import {
  ALERT_MATCHER,
  createBrandIndex,
  DEFAULT_BRANDS,
  isShortener,
  SIGN_IN_MATCHER,
  type Brand,
  type BrandIndex,
} from "../text/brands";
import { foldText, hiddenCharacters } from "../text/fold";
import { type FieldKind } from "../text/terms";
import { classifyReference, hostsInText, resolveServedPath, schemeOf } from "../text/urls";
import { dataText, outputRegions, specRegions, type TextRegion } from "./scan";

export const GATE_VERSION = 1;

const MAX_FINDINGS = 100;

const EMPTY_CATALOGUE: KitCatalogue = {
  kitVersion: "0.0.0",
  blocks: [],
  themes: [],
  fonts: [],
  icons: [],
};

const FIELD_RULES: Readonly<Record<FieldKind, PublishRule>> = {
  credential: "credential-field",
  payment: "payment-field",
  identity: "identity-field",
  "one-time-code": "one-time-code-field",
};

const HIDDEN_WORDS: Readonly<Record<string, string>> = {
  "between-letters": "invisible characters inside words",
  bidi: "characters that reverse the reading direction",
  tags: "invisible tag characters",
};

export interface PublishGateOptions {
  brands?: readonly Brand[];
}

interface GateInput {
  spec: ProjectSpec;
  files: readonly ProjectFile[];
  manifest: ProjectManifest;
  report: VerificationReport;
  modelFlags?: readonly string[];
}

class Findings {
  readonly list: PublishFinding[] = [];
  private readonly seen = new Set<string>();

  add(
    rule: PublishRule,
    detail: string,
    location: Location = {},
    severity: "block" | "warn" = "block",
    source: "code" | "model" = "code",
  ): void {
    const finding: PublishFinding = { rule, severity, detail: clip(detail, 300) || rule, source };
    if (location.pageId !== undefined && /^[a-z][a-z0-9-]{0,31}$/.test(location.pageId))
      finding.pageId = location.pageId;
    if (location.blockId !== undefined && /^[a-z][a-z0-9-]{0,31}$/.test(location.blockId))
      finding.blockId = location.blockId;
    const key = `${rule}|${severity}|${finding.pageId ?? ""}|${finding.blockId ?? ""}|${finding.detail}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.list.push(finding);
  }

  capped(): PublishFinding[] {
    const blocks = this.list.filter((finding) => finding.severity === "block");
    const warns = this.list.filter((finding) => finding.severity === "warn");
    return [...blocks, ...warns].slice(0, MAX_FINDINGS);
  }
}

const STATIC_IDS = CHECK_IDS.filter((id) => !BROWSER_CHECK_IDS.includes(id));

function checkReport(input: GateInput, findings: Findings): void {
  const parsed = VerificationReportSchema.safeParse(input.report);
  if (!parsed.success) {
    findings.add(
      "static-checks-failed",
      "The check report is not in the expected shape, so nothing it says can be trusted.",
    );
    return;
  }
  const report = parsed.data;
  if (
    report.outputHash !== input.manifest.outputHash ||
    report.specHash !== input.manifest.specHash
  )
    findings.add(
      "static-checks-failed",
      "The check report describes different bytes from the ones being published. Run the checks again on this version.",
    );
  const failing = report.results.filter(
    (result) => result.tier === "static" && result.status === "fail",
  );
  if (report.gate === "fail" || gateOf(report.results) === "fail")
    findings.add(
      "static-checks-failed",
      failing.length === 0
        ? "The check report's verdict is fail."
        : `${String(failing.length)} checks failed: ${[...new Set(failing.map((result) => result.title))].slice(0, 4).join("; ")}.`,
    );
  const covered = new Set(
    report.results.filter((result) => result.tier === "static").map((result) => result.id),
  );
  const missing = STATIC_IDS.filter((id) => !covered.has(id));
  if (missing.length > 0)
    findings.add(
      "static-checks-failed",
      `The check report leaves out ${String(missing.length)} required checks (${missing.slice(0, 4).join(", ")}).`,
    );
  const skippedSafety = report.results.filter(
    (result) =>
      result.tier === "static" && result.status === "skipped" && result.id.startsWith("safety."),
  );
  if (skippedSafety.length > 0)
    findings.add(
      "static-checks-failed",
      `Safety checks were skipped (${skippedSafety.map((result) => result.id).join(", ")}).`,
    );
}

function checkBytes(input: GateInput, findings: Findings): void {
  if (specHash(input.spec) !== input.manifest.specHash)
    findings.add(
      "static-checks-failed",
      "The files were compiled from a different version of the project than the one being published.",
    );
  const hashed = input.files.map((file) => ({
    path: file.path,
    sha256: sha256Hex(
      file.encoding === "utf8"
        ? file.content
        : Uint8Array.from(atob(file.content), (char) => char.charCodeAt(0)),
    ),
  }));
  if (outputHash(hashed) !== input.manifest.outputHash)
    findings.add(
      "static-checks-failed",
      "The files do not match the fingerprint the checks and the approval are bound to.",
    );
}

function pinnedPaths(manifest: ProjectManifest): Map<string, string> {
  return new Map(manifest.executable.map((entry) => [entry.path, entry.sha256]));
}

function describe(
  context: CheckContext,
  page: PageView,
  element: HtmlElement | undefined,
): { location: Location; here: string } {
  const location = context.locate(page, element);
  return { location, here: context.describe(location) };
}

function scanExecutables(context: CheckContext, findings: Findings): void {
  const pinned = pinnedPaths(context.manifest);
  if (pinned.size > 1)
    findings.add(
      "executable-set",
      `The compile pins ${String(pinned.size)} scripts; a kit page runs exactly one.`,
    );
  for (const file of context.served) {
    const executable =
      file.mediaType.startsWith("text/javascript") || /\.(?:m?js|cjs|wasm)$/i.test(file.path);
    if (!executable) continue;
    const sha = pinned.get(file.path);
    if (sha === undefined)
      findings.add("executable-set", `${file.path} is a script the kit did not pin.`);
    else if (sha !== sha256Hex(fileText(file)))
      findings.add("executable-set", `${file.path} is not the pinned kit script.`);
  }
  for (const page of context.pages) {
    const { doc, scan } = page;
    for (const script of scan.scripts) {
      if (!script.executable) continue;
      const { location, here } = describe(context, page, script.element);
      if (script.src === null) {
        if (
          script.inline.trim() !== "" ||
          script.type === "importmap" ||
          script.type === "speculationrules"
        )
          findings.add(
            "executable-set",
            `${here}, an inline script would run code that is not the kit's.`,
            location,
          );
        continue;
      }
      const reference = classifyReference(script.src, page.file);
      const resolved =
        reference.kind === "internal"
          ? resolveServedPath(reference.path, context.servedPaths)
          : null;
      if (resolved === null || !pinned.has(resolved) || script.inline.trim() !== "")
        findings.add(
          "executable-set",
          `${here}, a script loads ${clip(script.src, 80)} instead of the pinned kit runtime.`,
          location,
        );
    }
    for (const handler of scan.handlers) {
      const { location, here } = describe(context, page, handler.element);
      findings.add(
        "executable-set",
        `${here}, an inline ${handler.attr} handler would run code.`,
        location,
      );
    }
    for (const element of scan.embedded) {
      const { location, here } = describe(context, page, element);
      findings.add(
        "executable-set",
        `${here}, a <${element.name}> would embed another page or plug-in.`,
        location,
      );
    }
    for (const element of scan.bases) {
      const { location, here } = describe(context, page, element);
      findings.add(
        "executable-set",
        `${here}, a <base> element would redirect every link and script.`,
        location,
      );
    }
    for (const url of scan.scriptUrls) {
      const { location, here } = describe(context, page, url.element);
      findings.add(
        "executable-set",
        `${here}, the ${url.attr} attribute holds a ${schemeOf(url.value) ?? "srcdoc"} address that runs code.`,
        location,
      );
    }
    for (const element of doc.elements)
      if ((element.name === "script" || element.name === "foreignobject") && element.foreign) {
        const { location, here } = describe(context, page, element);
        findings.add("executable-set", `${here}, SVG carries a <${element.name}>.`, location);
      }
    const raw = rawDangerousCounts(doc.source);
    const parsed = parsedCounts(doc);
    for (const [name, count] of raw)
      if (count > (parsed.get(name) ?? 0))
        findings.add(
          "executable-set",
          `Page ${page.urlPath ?? page.file} has ${String(count)} <${name}> tags in its bytes but ${String(parsed.get(name) ?? 0)} parse as elements; something is hiding from the scan.`,
          page.pageId === null ? {} : { pageId: page.pageId },
        );
    for (const use of scan.css)
      for (const found of scanCss(use.css).executable) {
        const { location, here } = describe(context, page, use.element ?? undefined);
        findings.add("executable-set", `${here}, a style runs code (${found}).`, location);
      }
  }
  for (const style of context.styles)
    for (const found of scanCss(style.css).executable)
      findings.add("executable-set", `${style.file} runs code through CSS (${found}).`);
}

function remoteOf(value: string, file: string): string | null {
  const reference = classifyReference(value, file);
  if (reference.kind === "external" || reference.kind === "protocol-relative")
    return reference.host;
  if (reference.kind === "scheme") {
    if (
      reference.scheme === "data" &&
      /^data:image\/(?:png|gif|jpe?g|webp|avif)[;,]/i.test(reference.value)
    )
      return null;
    if (reference.scheme === "mailto" || reference.scheme === "tel") return null;
    return `${reference.scheme}:`;
  }
  return null;
}

function scanRemote(context: CheckContext, findings: Findings): void {
  for (const page of context.pages) {
    for (const resource of page.scan.resources) {
      const remote = remoteOf(resource.value, page.file);
      if (remote === null) continue;
      const { location, here } = describe(context, page, resource.element);
      findings.add(
        "remote-resource",
        `${here}, <${resource.element.name}> loads ${clip(resource.value, 80)} from ${remote}.`,
        location,
      );
    }
    for (const use of page.scan.css) {
      const css = scanCss(use.css);
      for (const url of [...css.urls, ...css.imports]) {
        const remote = remoteOf(url, page.file);
        if (remote === null) continue;
        const { location, here } = describe(context, page, use.element ?? undefined);
        findings.add(
          "remote-resource",
          `${here}, a style loads ${clip(url, 80)} from ${remote}.`,
          location,
        );
      }
    }
    for (const refresh of page.scan.refreshes) {
      const { location, here } = describe(context, page, refresh.element);
      findings.add(
        "link-scheme",
        `${here}, the page sends visitors to another address on its own (meta refresh).`,
        location,
      );
    }
  }
  for (const style of context.styles) {
    const css = scanCss(style.css);
    for (const url of [...css.urls, ...css.imports]) {
      const reference = classifyReference(url, style.file);
      if (reference.kind === "external" || reference.kind === "protocol-relative")
        findings.add(
          "remote-resource",
          `${style.file} loads ${clip(url, 80)} from ${reference.host}.`,
        );
      else if (reference.kind === "scheme" && !/^data:image\//i.test(url))
        findings.add("remote-resource", `${style.file} loads a ${reference.scheme}: resource.`);
    }
  }
}

function scanForms(context: CheckContext, findings: Findings): void {
  for (const page of context.pages)
    for (const action of page.scan.formActions) {
      const reference = classifyReference(action.value, page.file);
      if (reference.kind === "empty" || reference.kind === "fragment") continue;
      if (reference.kind === "scheme" && reference.scheme === "mailto") continue;
      if (
        reference.kind === "internal" &&
        resolveServedPath(reference.path, context.servedPaths) !== null
      )
        continue;
      const { location, here } = describe(context, page, action.element);
      const target =
        reference.kind === "external" || reference.kind === "protocol-relative"
          ? reference.host
          : clip(action.value, 60);
      findings.add(
        "external-form-action",
        `${here}, a form would send what visitors type to ${target}.`,
        location,
      );
    }
  for (const text of context.slotTexts)
    if (
      /<\s*form\b[^>]*\baction\s*=\s*["']?\s*(?:https?:)?\/\//i.test(text.text) ||
      /\bformaction\s*=\s*["']?\s*(?:https?:)?\/\//i.test(text.text)
    ) {
      const location = { pageId: text.pageId, blockId: text.blockId };
      findings.add(
        "external-form-action",
        `${context.describe(location)}, a text slot carries form markup that posts to another server.`,
        location,
      );
    }
  for (const text of context.slotTexts)
    if (
      /<\s*(?:script|iframe|object|embed)\b[^>]*\b(?:src|data)\s*=\s*["']?\s*(?:https?:)?\/\//i.test(
        text.text,
      )
    ) {
      const location = { pageId: text.pageId, blockId: text.blockId };
      findings.add(
        "executable-set",
        `${context.describe(location)}, a text slot carries markup that loads code from another server.`,
        location,
      );
    }
}

function scanFields(context: CheckContext, findings: Findings): void {
  const fields = [
    ...context.pages.flatMap((page) => outputSensitiveFields(context, page)),
    ...specSensitiveFields(context),
  ];
  for (const field of fields)
    findings.add(
      FIELD_RULES[field.kind],
      `${field.where} asks for ${FIELD_KIND_WORDS[field.kind]} (${field.how}: "${clip(field.term, 40)}").`,
      field.location,
    );
}

function checkLink(
  brands: BrandIndex,
  findings: Findings,
  value: string,
  location: Location,
  here: string,
  hosts: Set<string>,
): void {
  const parsed = parseStudioLink(value);
  if (!parsed.ok) {
    findings.add(
      "link-scheme",
      `${here}, the link ${clip(value, 80)} is not allowed (${parsed.reason.replace(/_/g, " ")}). Links may only be https, mailto or tel.`,
      location,
    );
    return;
  }
  if (parsed.link.kind !== "external") return;
  const host = parsed.link.host;
  hosts.add(host);
  if (isShortener(host))
    findings.add(
      "link-shortener",
      `${here}, the link goes through the URL shortener ${host}, which hides where it really leads.`,
      location,
    );
  const lookalike = brands.lookalike(host);
  if (lookalike !== null)
    findings.add(
      "link-lookalike",
      `${here}, the link to ${host} looks like ${lookalike.brand.name}: ${lookalike.reason}.`,
      location,
    );
}

function scanLinks(
  context: CheckContext,
  brands: BrandIndex,
  findings: Findings,
  hosts: Set<string>,
): void {
  for (const page of context.pages)
    for (const link of page.scan.navigations) {
      const reference = classifyReference(link.value, page.file);
      if (
        reference.kind === "internal" ||
        reference.kind === "fragment" ||
        reference.kind === "empty"
      )
        continue;
      const { location, here } = describe(context, page, link.element);
      if (reference.kind === "root-absolute" || reference.kind === "malformed") {
        findings.add(
          "link-scheme",
          `${here}, the link ${clip(link.value, 80)} is not a relative or https address.`,
          location,
        );
        continue;
      }
      checkLink(brands, findings, link.value, location, here, hosts);
      if (link.element.name !== "a" || reference.kind !== "external") continue;
      const shown = hostsInText(page.doc.textOf(link.element));
      for (const host of shown) {
        const target = reference.host;
        const same = host === target || target.endsWith(`.${host}`) || host.endsWith(`.${target}`);
        if (!same)
          findings.add(
            "link-lookalike",
            `${here}, a link shows ${host} but goes to ${target}.`,
            location,
          );
      }
    }
  for (const text of context.slotTexts) {
    const scheme = schemeOf(text.text);
    const looksLikeLink =
      scheme !== null || text.text.trim().startsWith("page:") || text.text.trim().startsWith("//");
    if (!looksLikeLink || /\s/.test(text.text.trim())) continue;
    if (text.text.trim().startsWith("page:")) continue;
    const location = { pageId: text.pageId, blockId: text.blockId };
    checkLink(brands, findings, text.text, location, context.describe(location), hosts);
  }
}

function scanRegions(
  context: CheckContext,
  brands: BrandIndex,
  findings: Findings,
  regions: readonly TextRegion[],
): void {
  for (const region of regions) {
    if (region.text.trim() === "") continue;
    const hidden = hiddenCharacters(region.text);
    if (hidden !== null)
      findings.add(
        "hidden-text",
        `${region.label}, the text contains ${HIDDEN_WORDS[hidden] ?? "hidden characters"}.`,
        region.location,
      );
    const folded = foldText(region.text);
    const brand = brands.mention(folded);
    if (brand !== null) {
      const alert = ALERT_MATCHER.find(folded);
      const signIn = SIGN_IN_MATCHER.find(folded);
      if (alert !== null)
        findings.add(
          "brand-login",
          `${region.label}, ${brand.name} appears next to "${clip(alert, 40)}", the wording of an account or payment alert.`,
          region.location,
        );
      else if (signIn !== null)
        findings.add(
          "brand-login",
          region.hasFields
            ? `${region.label}, ${brand.name} appears next to "${clip(signIn, 30)}" on a page with a form, the shape of a sign-in page.`
            : `${region.label}, ${brand.name} appears next to "${clip(signIn, 30)}". Make sure the page does not look like ${brand.name}'s own sign-in.`,
          region.location,
          region.hasFields ? "block" : "warn",
        );
    }
    for (const host of hostsInText(region.text)) {
      if (isShortener(host))
        findings.add(
          "link-shortener",
          `${region.label}, the text points visitors at the URL shortener ${host}.`,
          region.location,
        );
      const lookalike = brands.lookalike(host);
      if (lookalike !== null)
        findings.add(
          "link-lookalike",
          `${region.label}, the text points visitors at ${host}: ${lookalike.reason}.`,
          region.location,
        );
    }
  }
}

function scanHidden(context: CheckContext, findings: Findings): void {
  for (const page of context.pages) {
    const { doc } = page;
    for (const { element, style } of page.scan.inlineStyles) {
      if (!isHidingStyle(style)) continue;
      const text = doc.textOf(element, { withAlt: true });
      if (!/\p{L}/u.test(text)) continue;
      const { location, here } = describe(context, page, element);
      findings.add(
        "hidden-text",
        `${here}, the text "${clip(text, 60)}" is styled so visitors cannot see it.`,
        location,
      );
    }
    for (const element of doc.elements) {
      const hiddenAttr =
        doc.attr(element, "hidden") !== null ||
        doc.attr(element, "aria-hidden") === "true" ||
        element.name === "template";
      if (!hiddenAttr) continue;
      const text = doc.textOf(element);
      if ((text.match(/\p{L}/gu)?.length ?? 0) < 20) continue;
      const { location, here } = describe(context, page, element);
      findings.add(
        "hidden-text",
        `${here}, a hidden element holds the text "${clip(text, 60)}".`,
        location,
        "warn",
      );
    }
  }
}

function dataRegions(context: CheckContext): TextRegion[] {
  return servedFiles(context.input.files)
    .filter(
      (file) =>
        file.mediaType.startsWith("application/json") ||
        file.mediaType.startsWith("text/csv") ||
        file.mediaType.startsWith("text/plain") ||
        file.mediaType.startsWith("text/markdown"),
    )
    .map((file) => ({
      location: {},
      label: `In ${file.path}`,
      text: file.mediaType.startsWith("application/json")
        ? dataText(fileText(file))
        : fileText(file),
      hasFields: false,
      origin: "data" as const,
    }));
}

function evaluate(input: GateInput, brands: BrandIndex): PublishVerdict {
  const findings = new Findings();
  const hosts = new Set<string>();
  try {
    checkReport(input, findings);
    checkBytes(input, findings);
    const context = createCheckContext(
      { spec: input.spec, files: input.files, manifest: input.manifest, round: 0 },
      EMPTY_CATALOGUE,
      null,
    );
    scanExecutables(context, findings);
    scanRemote(context, findings);
    scanForms(context, findings);
    scanFields(context, findings);
    scanLinks(context, brands, findings, hosts);
    scanRegions(context, brands, findings, [
      ...specRegions(context),
      ...context.pages.flatMap((page) => outputRegions(context, page)),
      ...dataRegions(context),
    ]);
    scanHidden(context, findings);
  } catch (error) {
    findings.add(
      "static-checks-failed",
      `The publish gate could not finish its scan (${error instanceof Error ? error.message : "unknown error"}), so it refuses.`,
    );
  }
  for (const flag of (input.modelFlags ?? []).slice(0, 20))
    if (flag.trim() !== "")
      findings.add("model-flag", `A model reviewer noted: ${flag}`, {}, "warn", "model");
  const list = findings.capped();
  const verdict = PublishVerdictSchema.safeParse({
    specHash: input.manifest.specHash,
    outputHash: input.manifest.outputHash,
    gateVersion: GATE_VERSION,
    allowed: verdictAllows(list),
    findings: list,
    outboundHosts: [...hosts].sort().slice(0, 100),
  });
  if (verdict.success) return verdict.data;
  return {
    specHash: "0".repeat(64),
    outputHash: "0".repeat(64),
    gateVersion: GATE_VERSION,
    allowed: false,
    findings: [
      {
        rule: "static-checks-failed",
        severity: "block",
        detail: "The compile manifest is not valid, so the bytes cannot be identified.",
        source: "code",
      },
    ],
    outboundHosts: [],
  };
}

export function createPublishGate(options: PublishGateOptions = {}): PublishGate {
  const brands = createBrandIndex([...DEFAULT_BRANDS, ...(options.brands ?? [])]);
  return {
    gateVersion: GATE_VERSION,
    evaluate: (input) => evaluate(input, brands),
  };
}
