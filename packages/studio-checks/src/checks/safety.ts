import { EXECUTABLE_MEDIA_TYPES, type CheckResult } from "@delegate/studio";
import { sha256Hex } from "@delegate/studio/node";

import { type CheckContext, type PageView } from "../checker/context";
import { emit, plural, quote, type Finding } from "../checker/results";
import { FIELD_KIND_WORDS, outputSensitiveFields, specSensitiveFields } from "../scan/fields";
import { parsedCounts, rawDangerousCounts, scanCss } from "../scan/output";
import { classifyReference, resolveServedPath, schemeOf } from "../text/urls";

function pinnedPaths(context: CheckContext): Map<string, string> {
  return new Map(context.manifest.executable.map((entry) => [entry.path, entry.sha256]));
}

export function safetyExecutableSet(context: CheckContext): CheckResult[] {
  const title = "Only the kit's own script can run";
  const findings: Finding[] = [];
  const pinned = pinnedPaths(context);
  if (pinned.size > 1)
    findings.push({
      status: "fail",
      evidence: `The compile pins ${String(pinned.size)} scripts; a kit site runs exactly one.`,
      measured: pinned.size,
    });
  for (const file of context.served) {
    const executable =
      (EXECUTABLE_MEDIA_TYPES as readonly string[]).includes(file.mediaType) ||
      /\.(?:m?js|cjs|wasm)$/i.test(file.path);
    if (!executable) continue;
    const sha = pinned.get(file.path);
    if (sha === undefined)
      findings.push({
        status: "fail",
        evidence: `${file.path} is a script that the kit did not pin.`,
        measured: file.path,
      });
    else if (sha !== sha256Hex(context.text(file)) || sha !== file.sha256)
      findings.push({
        status: "fail",
        evidence: `${file.path} is not the pinned kit script: its fingerprint differs.`,
        measured: file.path,
      });
  }
  for (const page of context.pages) findings.push(...pageExecutables(context, page, pinned));
  for (const style of context.styles)
    for (const found of scanCss(style.css).executable)
      findings.push({
        status: "fail",
        evidence: `${style.file} runs code through CSS (${quote(found, 20)}).`,
      });
  const [only] = [...pinned.keys()];
  return emit("safety.executable-set", title, findings, {
    status: "pass",
    evidence:
      only === undefined
        ? "Nothing on the site can run code: no scripts, handlers or frames."
        : `The only code is the kit runtime ${only} (${(pinned.get(only) ?? "").slice(0, 12)}); no inline scripts, event handlers, frames or plug-ins.`,
    measured: pinned.size,
  });
}

function pageExecutables(
  context: CheckContext,
  page: PageView,
  pinned: Map<string, string>,
): Finding[] {
  const findings: Finding[] = [];
  const { doc, scan } = page;
  for (const script of scan.scripts) {
    const location = context.locate(page, script.element);
    const here = context.describe(location);
    if (!script.executable) continue;
    if (script.src === null) {
      if (
        script.inline.trim() !== "" ||
        script.type === "importmap" ||
        script.type === "speculationrules"
      )
        findings.push({
          status: "fail",
          evidence: `${here}, an inline <script> carries its own code.`,
          ...location,
        });
      continue;
    }
    if (script.inline.trim() !== "")
      findings.push({
        status: "fail",
        evidence: `${here}, a <script> carries inline code next to its src.`,
        ...location,
      });
    const reference = classifyReference(script.src, page.file);
    const resolved =
      reference.kind === "internal" ? resolveServedPath(reference.path, context.servedPaths) : null;
    if (resolved === null || !pinned.has(resolved))
      findings.push({
        status: "fail",
        evidence: `${here}, a <script> loads ${quote(script.src, 60)}, which is not the pinned kit runtime.`,
        ...location,
      });
  }
  for (const handler of scan.handlers.slice(0, 6)) {
    const location = context.locate(page, handler.element);
    findings.push({
      status: "fail",
      evidence: `${context.describe(location)}, <${handler.element.name}> has an inline ${handler.attr} handler.`,
      ...location,
    });
  }
  for (const element of scan.embedded) {
    const location = context.locate(page, element);
    findings.push({
      status: "fail",
      evidence: `${context.describe(location)}, a <${element.name}> embeds another document or plug-in.`,
      ...location,
    });
  }
  for (const element of scan.bases) {
    const location = context.locate(page, element);
    findings.push({
      status: "fail",
      evidence: `${context.describe(location)}, a <base> element changes where every link points.`,
      ...location,
    });
  }
  for (const url of scan.scriptUrls) {
    const location = context.locate(page, url.element);
    findings.push({
      status: "fail",
      evidence: `${context.describe(location)}, ${url.attr} holds a ${schemeOf(url.value) ?? "document"} address that runs code.`,
      ...location,
    });
  }
  const raw = rawDangerousCounts(doc.source);
  const parsed = parsedCounts(doc);
  for (const [name, count] of raw)
    if (count > (parsed.get(name) ?? 0))
      findings.push({
        status: "fail",
        evidence: `page ${page.urlPath ?? page.file} has ${String(count)} <${name}> tags in its bytes but only ${String(parsed.get(name) ?? 0)} parse as elements; markup is hiding from the scanner.`,
        ...(page.pageId === null ? {} : { pageId: page.pageId }),
      });
  return findings;
}

function isRemote(value: string, page: PageView): string | null {
  const reference = classifyReference(value, page.file);
  if (reference.kind === "external") return reference.host;
  if (reference.kind === "protocol-relative") return reference.host;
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

export function safetyNoRemoteResources(context: CheckContext): CheckResult[] {
  const title = "The site loads nothing from other servers";
  const findings: Finding[] = [];
  let references = 0;
  for (const page of context.pages) {
    for (const resource of page.scan.resources) {
      references += 1;
      const remote = isRemote(resource.value, page);
      if (remote === null) continue;
      const location = context.locate(page, resource.element);
      findings.push({
        status: "fail",
        evidence: `${context.describe(location)}, <${resource.element.name}> loads ${quote(resource.value, 60)} from ${remote}. Visitors' browsers would contact that server on every visit.`,
        ...location,
        measured: remote,
      });
    }
    for (const refresh of page.scan.refreshes) {
      const location = context.locate(page, refresh.element);
      findings.push({
        status: "fail",
        evidence: `${context.describe(location)}, a <meta http-equiv="refresh"> moves visitors to another address on its own.`,
        ...location,
      });
    }
    for (const use of page.scan.css)
      for (const url of [...scanCss(use.css).urls, ...scanCss(use.css).imports]) {
        references += 1;
        const remote = isRemote(url, page);
        if (remote === null) continue;
        const location = context.locate(page, use.element ?? undefined);
        findings.push({
          status: "fail",
          evidence: `${context.describe(location)}, a style loads ${quote(url, 60)} from ${remote}.`,
          ...location,
          measured: remote,
        });
      }
  }
  for (const style of context.styles) {
    const css = scanCss(style.css);
    for (const url of [...css.urls, ...css.imports]) {
      references += 1;
      const reference = classifyReference(url, style.file);
      const remote =
        reference.kind === "external" || reference.kind === "protocol-relative"
          ? reference.host
          : reference.kind === "scheme" &&
              !/^data:image\/(?:png|gif|jpe?g|webp|avif|svg\+xml)[;,]/i.test(url)
            ? `${reference.scheme}:`
            : null;
      if (remote !== null)
        findings.push({
          status: "fail",
          evidence: `${style.file} loads ${quote(url, 60)} from ${remote}.`,
          measured: remote,
        });
    }
  }
  return emit("safety.no-remote-resources", title, findings, {
    status: "pass",
    evidence: `${plural(references, "resource reference")} checked; every one is a file of the site itself, so a visit contacts no other server.`,
    measured: references,
  });
}

export function safetyNoCredentialFields(context: CheckContext): CheckResult[] {
  const title = "No field asks for passwords, cards or IDs";
  const findings: Finding[] = [];
  const seen = new Set<string>();
  const fields = [
    ...context.pages.flatMap((page) => outputSensitiveFields(context, page)),
    ...specSensitiveFields(context),
  ];
  for (const field of fields) {
    const key = `${field.location.pageId ?? ""}/${field.location.blockId ?? ""}/${field.kind}/${field.how}`;
    if (seen.has(key)) continue;
    seen.add(key);
    findings.push({
      status: "fail",
      evidence: `${field.where} asks for ${FIELD_KIND_WORDS[field.kind]} (${field.how}: ${quote(field.term, 30)}). Kit sites never collect these.`,
      ...field.location,
      measured: field.kind,
      fixable: field.how !== "input type" && context.refillable(field.location),
    });
  }
  let controls = 0;
  for (const page of context.pages) controls += page.scan.controls.length;
  return emit("safety.no-credential-fields", title, findings, {
    status: "pass",
    evidence:
      controls === 0
        ? "The site has no input fields."
        : `${plural(controls, "field")} checked; none asks for a password, card or bank details, an identity number or a one-time code.`,
    measured: controls,
  });
}

export function safetyNoExternalFormAction(context: CheckContext): CheckResult[] {
  const title = "Forms send nothing to other servers";
  const findings: Finding[] = [];
  let forms = 0;
  for (const page of context.pages) {
    forms += page.scan.forms.length;
    for (const action of page.scan.formActions) {
      const reference = classifyReference(action.value, page.file);
      const location = context.locate(page, action.element);
      if (reference.kind === "empty" || reference.kind === "fragment") continue;
      if (reference.kind === "scheme" && reference.scheme === "mailto") continue;
      if (
        reference.kind === "internal" &&
        resolveServedPath(reference.path, context.servedPaths) !== null
      )
        continue;
      const target =
        reference.kind === "external" || reference.kind === "protocol-relative"
          ? reference.host
          : reference.kind === "scheme"
            ? `${reference.scheme}:`
            : action.value;
      findings.push({
        status: "fail",
        evidence: `${context.describe(location)}, a form sends what visitors type to ${quote(target, 60)}. Kit forms only open the visitor's e-mail app.`,
        ...location,
        measured: target,
      });
    }
    for (const control of page.scan.controls) {
      const form = page.doc.attr(control, "form");
      if (form !== null && page.doc.ids.get(form) === undefined) {
        const location = context.locate(page, control);
        findings.push({
          status: "warn",
          evidence: `${context.describe(location)}, a field belongs to a form that is not on the page.`,
          ...location,
        });
      }
    }
  }
  for (const text of context.slotTexts)
    if (
      /<\s*form\b[^>]*\baction\s*=\s*["']?\s*(?:https?:)?\/\//i.test(text.text) ||
      /\bformaction\s*=\s*["']?\s*(?:https?:)?\/\//i.test(text.text)
    ) {
      const location = { pageId: text.pageId, blockId: text.blockId };
      findings.push({
        status: "fail",
        evidence: `${context.describe(location)}, ${text.label.toLowerCase()} carries form markup that posts to another server.`,
        ...location,
        slot: text.slot,
        fixable: context.refillable(location, text.slot),
      });
    }
  return emit("safety.no-external-form-action", title, findings, {
    status: "pass",
    evidence:
      forms === 0
        ? "The site has no forms."
        : `${plural(forms, "form")} checked; each one stays on the page or hands off to the visitor's e-mail app.`,
    measured: forms,
  });
}
