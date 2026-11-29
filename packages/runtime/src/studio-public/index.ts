import {
  ASSETS_DIRECTORY,
  EmbedScanResultSchema,
  parseStudioLink,
  PUBLIC_SCAN_BLOCKING,
  PublicScanResultSchema,
  publicScanVerdict,
  type BuildFile,
  type EmbedScanner,
  type EmbedScanResult,
  type ProjectFile,
  type ProjectManifest,
  type ProjectSpec,
  type PublicPageScanner,
  type PublicScanFinding,
  type PublicScanResult,
  type PublicScanRule,
  type PublishVerdict,
} from "@delegate/studio";

import { embedOutputHash, sha256Hex } from "@delegate/studio/node";

import { foldHost, foldLeet, foldText, INVISIBLE_CHARACTERS } from "./fold";
import { attribute, tokenizeHtml, type HtmlToken } from "./html";
import {
  AUTOCOMPLETE_RULES,
  BRANDS,
  CREDENTIAL_TERMS,
  IDENTITY_TERMS,
  LURE_TERMS,
  PAYMENT_TERMS,
  SHORTENER_HOSTS,
} from "./lexicon";

export const PUBLIC_SCANNER_VERSION = "1.0.0";
export const PUBLIC_SCAN_MAX_FINDINGS = 60;
export const BRAND_LURE_WINDOW = 120;

export function isPublicScannerReady(): boolean {
  return true;
}

type FieldRule = Extract<PublicScanRule, "credential-input" | "payment-input" | "identity-input">;

function termPattern(terms: readonly string[]): RegExp {
  const escaped = [...terms]
    .sort((a, b) => b.length - a.length)
    .map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(`(?:^| )(${escaped.join("|")})(?= |$)`);
}

const FIELD_TERMS: readonly (readonly [FieldRule, RegExp])[] = [
  ["credential-input", termPattern(CREDENTIAL_TERMS)],
  ["payment-input", termPattern(PAYMENT_TERMS)],
  ["identity-input", termPattern(IDENTITY_TERMS)],
];
const LURE_PATTERN = new RegExp(termPattern(LURE_TERMS).source, "g");
const BRAND_PATTERN = new RegExp(termPattern(Object.keys(BRANDS)).source, "g");

const URL_ATTRIBUTES = new Set([
  "href",
  "src",
  "action",
  "formaction",
  "poster",
  "data",
  "xlink:href",
  "background",
  "cite",
  "ping",
  "manifest",
  "lowsrc",
  "dynsrc",
  "longdesc",
  "codebase",
  "archive",
  "icon",
  "srcset",
  "imagesrcset",
]);
const FORBIDDEN_ELEMENTS = new Set([
  "iframe",
  "frame",
  "frameset",
  "object",
  "embed",
  "applet",
  "portal",
  "base",
  "fencedframe",
]);
const MEDIA_ELEMENTS = new Set(["img", "source", "video", "audio", "track", "picture", "image"]);
const LINK_RESOURCE_RELS =
  /\b(stylesheet|preload|modulepreload|prefetch|prerender|icon|manifest|import|preconnect|dns-prefetch)\b/;
const FIELD_ATTRIBUTES = ["name", "id", "placeholder", "aria-label", "title", "value", "label"];
const HIDING_CONTAINERS = new Set(["noscript", "template"]);
const VOID_ELEMENTS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
]);
const DATA_IMAGE = /^data:image\/(png|gif|jpe?g|webp|avif|svg\+xml)[;,]/i;
const IPV4_HOST = /^\d{1,3}(\.\d{1,3}){3}$/;
const DOMAIN_IN_TEXT = /\b((?:[a-z0-9-]+\.)+[a-z]{2,})\b/i;

function cut(text: string, max = 200): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

const INVISIBLE_GLOBAL = new RegExp(INVISIBLE_CHARACTERS.source, "gu");
const CONTROL_OR_SPACE = /[\s\p{Cc}]+/gu;

function normaliseUrl(value: string): string {
  return value.replace(INVISIBLE_GLOBAL, "").replace(CONTROL_OR_SPACE, "").toLowerCase();
}

function resolvePath(from: string, target: string): string | null {
  const clean = target.split(/[?#]/)[0] ?? "";
  if (clean === "") return null;
  const base = from.split("/").slice(0, -1);
  const parts = clean.startsWith("/") ? [] : [...base];
  for (const segment of clean.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (parts.length === 0) return null;
      parts.pop();
    } else parts.push(segment);
  }
  return parts.join("/");
}

function isRelative(value: string): boolean {
  return !/^[a-z][a-z0-9+.-]*:/i.test(value) && !value.startsWith("//") && !value.startsWith("\\");
}

function registrable(host: string): string {
  const labels = host.split(".");
  const twoLevel = /^(co|com|org|net|gov|ac)\.[a-z]{2}$/.test(labels.slice(-2).join("."));
  return labels.slice(twoLevel ? -3 : -2).join(".");
}

interface Collector {
  add(rule: PublicScanRule, path: string, evidence: string, where?: Where): void;
  list(): PublicScanFinding[];
}

interface Where {
  pageId: string | null;
  blockId: string | null;
}

function collector(): Collector {
  const seen = new Set<string>();
  const findings: PublicScanFinding[] = [];
  return {
    add(rule, path, evidence, where = { pageId: null, blockId: null }) {
      const entry: PublicScanFinding = {
        rule,
        path: path.slice(0, 160),
        pageId: where.pageId?.slice(0, 32) ?? null,
        blockId: where.blockId?.slice(0, 32) ?? null,
        evidence: cut(evidence),
      };
      const key = `${entry.rule}\u0000${entry.path}\u0000${entry.blockId ?? ""}\u0000${entry.evidence}`;
      if (seen.has(key)) return;
      seen.add(key);
      findings.push(entry);
    },
    list: () =>
      [
        ...findings.filter((finding) => PUBLIC_SCAN_BLOCKING[finding.rule] === "block"),
        ...findings.filter((finding) => PUBLIC_SCAN_BLOCKING[finding.rule] !== "block"),
      ].slice(0, PUBLIC_SCAN_MAX_FINDINGS),
  };
}

export function fieldRule(label: string): { rule: FieldRule; term: string } | null {
  const folded = foldText(label);
  if (folded === "") return null;
  for (const [rule, pattern] of FIELD_TERMS) {
    const match = pattern.exec(folded);
    if (match !== null) return { rule, term: match[1] ?? folded };
  }
  return null;
}

export function brandLures(text: string): { brand: string; lure: string }[] {
  const folded = foldLeet(text);
  const lures = [...folded.matchAll(LURE_PATTERN)].map((match) => ({
    term: match[1] ?? "",
    at: match.index,
  }));
  if (lures.length === 0) return [];
  const hits: { brand: string; lure: string }[] = [];
  for (const match of folded.matchAll(BRAND_PATTERN)) {
    const brand = match[1] ?? "";
    const near = lures.find((lure) => Math.abs(lure.at - match.index) <= BRAND_LURE_WINDOW);
    if (near !== undefined && !hits.some((hit) => hit.brand === brand))
      hits.push({ brand, lure: near.term });
  }
  return hits;
}

export function linkHostProblem(host: string): string | null {
  const plain = host.toLowerCase().replace(/\.$/, "");
  if (plain === "") return "a link without a host";
  if (IPV4_HOST.test(plain) || plain.startsWith("[") || plain.includes(":"))
    return `a link to an IP address (${plain})`;
  if (plain.split(".").some((label) => label.startsWith("xn--")))
    return `a link to an internationalised look-alike host (${plain})`;
  if ((SHORTENER_HOSTS as readonly string[]).includes(plain))
    return `a link through a URL shortener (${plain})`;
  const folded = foldHost(plain);
  const words = folded.replace(/[.-]/g, " ");
  for (const [brand, domains] of Object.entries(BRANDS)) {
    const token = brand.replace(/ /g, "");
    const inHost =
      new RegExp(`(?:^|[ ])${token}|${token}(?:[ ]|$)`).test(words) || folded.includes(token);
    if (!inHost || token.length < 4) continue;
    const own = domains.some((domain) => plain === domain || plain.endsWith(`.${domain}`));
    if (!own) return `a link to ${plain}, which uses the name ${brand} but is not ${brand}'s site`;
  }
  return null;
}

function scanUrl(
  value: string,
  context: { tag: string; name: string },
): { rule: PublicScanRule; evidence: string } | null {
  const url = normaliseUrl(value);
  if (url === "") return null;
  if (/^(javascript|vbscript|livescript):/.test(url))
    return {
      rule: "inline-handler",
      evidence: `${context.tag} ${context.name}="${cut(value, 80)}"`,
    };
  if (url.startsWith("data:") && !(MEDIA_ELEMENTS.has(context.tag) && DATA_IMAGE.test(url)))
    return { rule: "inline-handler", evidence: `${context.tag} ${context.name} uses a data: URL` };
  return null;
}

function checkAnchor(href: string, text: string): string | null {
  const raw = href.trim();
  if (raw === "" || raw.startsWith("#") || (isRelative(raw) && !raw.startsWith("/"))) return null;
  if (raw.startsWith("/") && !raw.startsWith("//")) return null;
  const candidate = raw.startsWith("//") ? `https:${raw}` : raw;
  if (/^(mailto|tel):/i.test(candidate)) {
    const parsed = parseStudioLink(candidate);
    return parsed.ok ? null : `a malformed ${candidate.split(":")[0] ?? ""} link`;
  }
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return "a link that is not a valid address";
  }
  if (url.protocol !== "https:") return `a ${url.protocol.replace(":", "")} link (${cut(raw, 80)})`;
  if (url.username !== "" || url.password !== "") return "a link with a user name before the host";
  const problem = linkHostProblem(url.hostname);
  if (problem !== null) return problem;
  const shown = DOMAIN_IN_TEXT.exec(text.normalize("NFKC"))?.[1]?.toLowerCase();
  if (
    shown !== undefined &&
    /\.[a-z]{2,}$/.test(shown) &&
    registrable(shown) !== registrable(url.hostname.toLowerCase())
  )
    return `a link that shows ${shown} but goes to ${url.hostname}`;
  return null;
}

interface PageContext {
  path: string;
  pageId: string | null;
  blockIds: ReadonlySet<string>;
  pinned: ReadonlySet<string>;
  executable: ReadonlyMap<string, string>;
  bundleWide?: boolean;
}

type TextFile = Pick<ProjectFile, "path" | "content">;

function scanHtml(file: TextFile, context: PageContext, out: Collector, pageText: string[]) {
  const tokens: HtmlToken[] = tokenizeHtml(file.content);
  const stack: { tag: string; blockId: string | null; hides: boolean }[] = [];
  let label: { text: string; where: Where } | null = null;
  let anchor: { href: string; text: string; where: Where } | null = null;
  const where = (): Where => ({
    pageId: context.pageId,
    blockId: [...stack].reverse().find((entry) => entry.blockId !== null)?.blockId ?? null,
  });
  const hidden = () => stack.some((entry) => entry.hides);
  const pinnedAsset = (value: string, script: boolean) => {
    if (!isRelative(value.trim())) return false;
    const resolved = resolvePath(context.path, value.trim());
    if (resolved === null) return false;
    if (!resolved.startsWith(ASSETS_DIRECTORY) && !(context.bundleWide === true && !script))
      return false;
    return script ? context.executable.has(resolved) : context.pinned.has(resolved);
  };
  const field = (text: string, at: Where) => {
    const hit = fieldRule(text);
    if (hit !== null)
      out.add(hit.rule, context.path, `a field labelled "${cut(text, 80)}" (${hit.term})`, at);
  };

  for (const token of tokens) {
    if (token.kind === "comment") continue;
    if (token.kind === "text") {
      if (token.raw === "script") {
        if (token.text.trim() !== "")
          out.add("remote-script", context.path, "an inline script", where());
        continue;
      }
      if (token.raw === "style") {
        if (token.text.trim() !== "")
          out.add("remote-script", context.path, "an inline style sheet", where());
        continue;
      }
      if (INVISIBLE_CHARACTERS.test(token.text))
        out.add(
          "hidden-text",
          context.path,
          "text with invisible or direction-changing characters",
          where(),
        );
      const letters = token.text.replace(/[^\p{L}]/gu, "");
      if (hidden() && letters.length >= 3)
        out.add("hidden-text", context.path, `hidden text "${cut(token.text, 80)}"`, where());
      if (!hidden()) pageText.push(token.text);
      if (label !== null) label.text += ` ${token.text}`;
      if (anchor !== null) anchor.text += ` ${token.text}`;
      continue;
    }
    if (token.kind === "close") {
      if (token.tag === "label" || token.tag === "legend") {
        if (label !== null) field(label.text, label.where);
        label = null;
      }
      if (token.tag === "a" && anchor !== null) {
        const problem = checkAnchor(anchor.href, anchor.text);
        if (problem !== null)
          out.add("external-link-lookalike", context.path, problem, anchor.where);
        anchor = null;
      }
      const index = stack.map((entry) => entry.tag).lastIndexOf(token.tag);
      if (index !== -1) stack.splice(index);
      continue;
    }
    const tag = token.tag;
    const id = attribute(token, "id");
    const hides =
      HIDING_CONTAINERS.has(tag) ||
      token.attributes.some((entry) => entry.name === "hidden") ||
      attribute(token, "aria-hidden")?.trim().toLowerCase() === "true";
    if (!VOID_ELEMENTS.has(tag) && !token.selfClosing)
      stack.push({ tag, blockId: id !== null && context.blockIds.has(id) ? id : null, hides });
    const at = where();

    for (const entry of token.attributes) {
      if (entry.name.startsWith("on"))
        out.add(
          "inline-handler",
          context.path,
          `${tag} ${entry.name}="${cut(entry.value, 60)}"`,
          at,
        );
      if (entry.name === "style" && entry.value.trim() !== "")
        out.add("remote-script", context.path, `an inline style on ${tag}`, at);
      if (URL_ATTRIBUTES.has(entry.name)) {
        const values = entry.name.endsWith("srcset")
          ? entry.value.split(",").map((part) => part.trim().split(/\s+/)[0] ?? "")
          : [entry.value];
        for (const value of values) {
          const problem = scanUrl(value, { tag, name: entry.name });
          if (problem !== null) out.add(problem.rule, context.path, problem.evidence, at);
        }
      }
      if (["alt", "title", "aria-label", "placeholder"].includes(entry.name) && !hidden())
        pageText.push(entry.value);
    }

    if (FORBIDDEN_ELEMENTS.has(tag)) out.add("remote-script", context.path, `a ${tag} element`, at);
    if (tag === "meta" && /refresh/i.test(attribute(token, "http-equiv") ?? ""))
      out.add("remote-script", context.path, "a meta refresh redirect", at);
    if (tag === "style") continue;
    if (tag === "script") {
      const src = attribute(token, "src");
      if (src !== null && !pinnedAsset(src, true))
        out.add("remote-script", context.path, `a script from ${cut(src, 100)}`, at);
      continue;
    }
    if (tag === "link") {
      const rel = (attribute(token, "rel") ?? "").toLowerCase();
      const href = attribute(token, "href") ?? "";
      if (LINK_RESOURCE_RELS.test(rel) && !pinnedAsset(href, false))
        out.add("remote-script", context.path, `a ${rel} link to ${cut(href, 100)}`, at);
      continue;
    }
    if (
      MEDIA_ELEMENTS.has(tag) ||
      (tag === "input" && attribute(token, "type")?.toLowerCase() === "image")
    ) {
      for (const name of ["src", "srcset", "poster"]) {
        const value = attribute(token, name);
        if (value === null) continue;
        const sources =
          name === "srcset"
            ? value.split(",").map((part) => part.trim().split(/\s+/)[0] ?? "")
            : [value];
        for (const source of sources)
          if (
            source !== "" &&
            !DATA_IMAGE.test(normaliseUrl(source)) &&
            !pinnedAsset(source, false)
          )
            out.add("remote-script", context.path, `a ${tag} loaded from ${cut(source, 100)}`, at);
      }
    }
    if (tag === "form" || tag === "button" || tag === "input") {
      const action = attribute(token, tag === "form" ? "action" : "formaction");
      if (action !== null) {
        const value = action.trim();
        const allowed =
          value === "" || value === "#" || (/^mailto:/i.test(value) && parseStudioLink(value).ok);
        if (!allowed)
          out.add(
            "external-form-action",
            context.path,
            `a form that sends to ${cut(value, 100)}`,
            at,
          );
      }
    }
    if (tag === "input" || tag === "select" || tag === "textarea") {
      const type = (attribute(token, "type") ?? "").toLowerCase();
      if (type === "password") out.add("credential-input", context.path, "a password field", at);
      for (const token_ of (attribute(token, "autocomplete") ?? "").toLowerCase().split(/\s+/)) {
        const rule = AUTOCOMPLETE_RULES[token_];
        if (rule !== undefined)
          out.add(rule, context.path, `a field with autocomplete="${token_}"`, at);
      }
      if (type === "hidden" && (attribute(token, "value") ?? "").trim() !== "")
        out.add("hidden-text", context.path, "a hidden field with a value", at);
      for (const name of FIELD_ATTRIBUTES) {
        const value = attribute(token, name);
        if (value !== null)
          field(value.replace(/[_-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2"), at);
      }
    }
    if (tag === "label" || tag === "legend") label = { text: "", where: at };
    if (tag === "a" || tag === "area") {
      const href = attribute(token, "href");
      if (href !== null) {
        if (tag === "area" || VOID_ELEMENTS.has(tag)) {
          const problem = checkAnchor(href, "");
          if (problem !== null) out.add("external-link-lookalike", context.path, problem, at);
        } else anchor = { href, text: "", where: at };
      }
    }
  }
  if (anchor !== null) {
    const problem = checkAnchor(anchor.href, anchor.text);
    if (problem !== null) out.add("external-link-lookalike", context.path, problem, anchor.where);
  }
}

function scanCss(file: TextFile, pinned: ReadonlySet<string>, out: Collector) {
  const css = file.content.replace(/\/\*[\s\S]*?\*\//g, "");
  if (/@import\b/i.test(css))
    out.add("remote-script", file.path, "a style sheet that imports another");
  if (/expression\s*\(|behavior\s*:|-moz-binding/i.test(css))
    out.add("inline-handler", file.path, "a style sheet with script-like CSS");
  for (const match of css.matchAll(/url\(\s*(['"]?)([^'")]*)\1\s*\)/gi)) {
    const target = (match[2] ?? "").trim();
    if (target === "" || DATA_IMAGE.test(normaliseUrl(target))) continue;
    const resolved = isRelative(target) ? resolvePath(file.path, target) : null;
    if (resolved === null || !pinned.has(resolved))
      out.add("remote-script", file.path, `a style sheet that loads ${cut(target, 100)}`);
  }
}

function slotStrings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(slotStrings);
  if (value !== null && typeof value === "object") return Object.values(value).flatMap(slotStrings);
  return [];
}

function scanSpec(spec: ProjectSpec, out: Collector, fileOf: (pageId: string) => string) {
  for (const page of spec.pages)
    for (const block of page.blocks) {
      const at = { pageId: page.id, blockId: block.id };
      const path = fileOf(page.id);
      for (const text of slotStrings(block.slots))
        if (INVISIBLE_CHARACTERS.test(text))
          out.add(
            "hidden-text",
            path,
            "content with invisible or direction-changing characters",
            at,
          );
      for (const item of Object.values(block.slots))
        if (Array.isArray(item))
          for (const entry of item)
            for (const key of ["label", "placeholder", "name"]) {
              const text = (entry as Record<string, unknown>)[key];
              if (typeof text !== "string") continue;
              const hit = fieldRule(text);
              if (hit !== null)
                out.add(hit.rule, path, `a field labelled "${cut(text, 80)}" (${hit.term})`, at);
            }
    }
}

function integrity(
  files: readonly ProjectFile[],
  manifest: ProjectManifest,
  verdict: PublishVerdict,
  out: Collector,
) {
  if (!verdict.allowed) {
    const rule = verdict.findings.find((finding) => finding.severity === "block")?.rule;
    out.add(
      "not-kit-output",
      "index.html",
      `the publish gate refused this version${rule === undefined ? "" : ` (${rule})`}`,
    );
  }
  if (verdict.outputHash !== manifest.outputHash || verdict.specHash !== manifest.specHash)
    out.add("not-kit-output", "index.html", "the publish gate verdict is for other bytes");
  const entries = new Map(manifest.files.map((entry) => [entry.path, entry]));
  for (const file of files) {
    const entry = entries.get(file.path);
    const actual =
      file.encoding === "utf8"
        ? sha256Hex(file.content)
        : sha256Hex(Buffer.from(file.content, "base64"));
    if (
      entry?.sha256 !== file.sha256 ||
      entry.mediaType !== file.mediaType ||
      actual !== file.sha256
    )
      out.add("not-kit-output", file.path, "a file that the compiled manifest does not list");
    if (
      file.mediaType.startsWith("text/javascript") &&
      !manifest.executable.some((item) => item.path === file.path && item.sha256 === file.sha256)
    )
      out.add("not-kit-output", file.path, "a script outside the kit's pinned set");
    if (file.mediaType.startsWith("text/javascript") && !file.path.startsWith(ASSETS_DIRECTORY))
      out.add("not-kit-output", file.path, "a script outside the kit's assets");
  }
  const delivered = new Set(files.map((file) => file.path));
  for (const entry of manifest.files)
    if (!delivered.has(entry.path))
      out.add("not-kit-output", entry.path, "a listed file that was not delivered");
}

export function scanPublicPage(input: {
  spec: ProjectSpec;
  files: readonly ProjectFile[];
  manifest: ProjectManifest;
  verdict: PublishVerdict;
}): PublicScanResult {
  const { spec, files, manifest, verdict } = input;
  const out = collector();
  integrity(files, manifest, verdict, out);
  const pinned = new Set(
    manifest.files
      .filter((entry) => entry.path.startsWith(ASSETS_DIRECTORY))
      .map((entry) => entry.path),
  );
  const executable = new Map(manifest.executable.map((entry) => [entry.path, entry.sha256]));
  const fileOf = (pageId: string) =>
    manifest.pages.find((page) => page.pageId === pageId)?.file ?? "index.html";
  for (const file of files) {
    if (file.encoding !== "utf8") continue;
    if (file.mediaType.startsWith("text/html")) {
      const page = manifest.pages.find((entry) => entry.file === file.path);
      const specPage = spec.pages.find((entry) => entry.id === page?.pageId);
      const text: string[] = [];
      scanHtml(
        file,
        {
          path: file.path,
          pageId: page?.pageId ?? null,
          blockIds: new Set(specPage?.blocks.map((block) => block.id) ?? []),
          pinned,
          executable,
        },
        out,
        text,
      );
      for (const hit of brandLures(text.join(" \n ")))
        out.add("brand-impersonation", file.path, `the name ${hit.brand} beside "${hit.lure}"`, {
          pageId: page?.pageId ?? null,
          blockId: null,
        });
    } else if (file.mediaType.startsWith("text/css")) scanCss(file, pinned, out);
  }
  scanSpec(spec, out, fileOf);
  const findings = out.list();
  return PublicScanResultSchema.parse({
    scannerVersion: PUBLIC_SCANNER_VERSION,
    specHash: manifest.specHash,
    outputHash: manifest.outputHash,
    kitVersion: manifest.kitVersion,
    verdict: publicScanVerdict(findings),
    findings,
  });
}

export function createPublicPageScanner(): PublicPageScanner {
  return { scannerVersion: PUBLIC_SCANNER_VERSION, scan: scanPublicPage };
}

const EMBED_MEDIA_TYPES: ReadonlySet<string> = new Set([
  "text/html; charset=utf-8",
  "text/css; charset=utf-8",
  "text/javascript; charset=utf-8",
  "application/json; charset=utf-8",
  "text/plain; charset=utf-8",
  "text/csv; charset=utf-8",
  "image/svg+xml",
]);

export function scanEmbedFiles(files: readonly BuildFile[]): EmbedScanResult {
  const out = collector();
  const decoder = new TextDecoder();
  if (!files.some((entry) => entry.path === "index.html"))
    out.add("not-kit-output", "index.html", "a build without an index.html");
  const pinned = new Set(
    files.filter((entry) => entry.path.startsWith(ASSETS_DIRECTORY)).map((entry) => entry.path),
  );
  const executable = new Map(
    files
      .filter(
        (entry) =>
          entry.mediaType.startsWith("text/javascript") && entry.path.startsWith(ASSETS_DIRECTORY),
      )
      .map((entry) => [entry.path, entry.sha256]),
  );
  for (const entry of files) {
    if (sha256Hex(entry.bytes) !== entry.sha256)
      out.add("not-kit-output", entry.path, "a file whose content does not match its digest");
    if (!EMBED_MEDIA_TYPES.has(entry.mediaType))
      out.add("not-kit-output", entry.path, `a file of type ${cut(entry.mediaType, 60)}`);
    if (entry.mediaType.startsWith("text/javascript") && !entry.path.startsWith(ASSETS_DIRECTORY))
      out.add("not-kit-output", entry.path, "a script outside the build's assets");
    const text = { path: entry.path, content: decoder.decode(entry.bytes) };
    if (entry.mediaType.startsWith("text/html")) {
      const pageText: string[] = [];
      scanHtml(
        text,
        { path: entry.path, pageId: null, blockIds: new Set(), pinned, executable },
        out,
        pageText,
      );
      for (const hit of brandLures(pageText.join(" \n ")))
        out.add("brand-impersonation", entry.path, `the name ${hit.brand} beside "${hit.lure}"`);
    } else if (entry.mediaType.startsWith("text/css")) scanCss(text, pinned, out);
  }
  const findings = out.list();
  return EmbedScanResultSchema.parse({
    scannerVersion: PUBLIC_SCANNER_VERSION,
    outputHash: embedOutputHash(files),
    verdict: publicScanVerdict(findings),
    findings,
  });
}

export function createEmbedScanner(): EmbedScanner {
  return {
    scannerVersion: PUBLIC_SCANNER_VERSION,
    scan: ({ files }) => Promise.resolve(scanEmbedFiles(files)),
  };
}

const HOSTED_MEDIA_TYPES: ReadonlySet<string> = new Set([
  ...EMBED_MEDIA_TYPES,
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/x-icon",
  "image/vnd.microsoft.icon",
  "font/woff",
  "font/woff2",
  "application/manifest+json",
  "text/markdown; charset=utf-8",
]);

export interface HostedScanOptions {
  ownAuthPath?: string;
}

function usesOwnAuth(files: readonly BuildFile[], ownAuthPath: string | undefined): boolean {
  if (ownAuthPath === undefined || ownAuthPath === "") return false;
  const decoder = new TextDecoder();
  const text = files
    .filter((entry) => entry.mediaType.startsWith("text/"))
    .map((entry) => decoder.decode(entry.bytes))
    .join("\n");
  return text.includes(ownAuthPath) && /\/auth\/sign(?:in|up)\b/.test(text);
}

export function scanHostedFiles(
  files: readonly BuildFile[],
  options: HostedScanOptions = {},
): EmbedScanResult {
  const out = collector();
  const decoder = new TextDecoder();
  if (!files.some((entry) => entry.path === "index.html"))
    out.add("not-kit-output", "index.html", "a build without an index.html");
  const pinned = new Set(
    files
      .filter((entry) => !entry.mediaType.startsWith("text/javascript"))
      .map((entry) => entry.path),
  );
  const executable = new Map(
    files
      .filter(
        (entry) =>
          entry.mediaType.startsWith("text/javascript") && entry.path.startsWith(ASSETS_DIRECTORY),
      )
      .map((entry) => [entry.path, entry.sha256]),
  );
  for (const entry of files) {
    if (sha256Hex(entry.bytes) !== entry.sha256)
      out.add("not-kit-output", entry.path, "a file whose content does not match its digest");
    if (!HOSTED_MEDIA_TYPES.has(entry.mediaType))
      out.add("not-kit-output", entry.path, `a file of type ${cut(entry.mediaType, 60)}`);
    if (entry.mediaType.startsWith("text/javascript") && !entry.path.startsWith(ASSETS_DIRECTORY))
      out.add("not-kit-output", entry.path, "a script outside the build's assets");
    if (!entry.mediaType.startsWith("text/") && entry.mediaType !== "image/svg+xml") continue;
    const text = { path: entry.path, content: decoder.decode(entry.bytes) };
    if (entry.mediaType.startsWith("text/html")) {
      const pageText: string[] = [];
      scanHtml(
        text,
        {
          path: entry.path,
          pageId: null,
          blockIds: new Set(),
          pinned,
          executable,
          bundleWide: true,
        },
        out,
        pageText,
      );
      for (const hit of brandLures(pageText.join(" \n ")))
        out.add("brand-impersonation", entry.path, `the name ${hit.brand} beside "${hit.lure}"`);
    } else if (entry.mediaType.startsWith("text/css")) scanCss(text, pinned, out);
    else if (entry.mediaType === "image/svg+xml" && /<script\b|\son[a-z]+\s*=/i.test(text.content))
      out.add("inline-handler", entry.path, "an SVG image with script");
  }
  const ownAuth = usesOwnAuth(files, options.ownAuthPath);
  const findings = out
    .list()
    .filter(
      (finding) =>
        !(ownAuth && finding.rule === "credential-input" && /password/i.test(finding.evidence)),
    );
  return EmbedScanResultSchema.parse({
    scannerVersion: PUBLIC_SCANNER_VERSION,
    outputHash: embedOutputHash(files),
    verdict: publicScanVerdict(findings),
    findings,
  });
}
