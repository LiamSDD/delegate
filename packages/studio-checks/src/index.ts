export const packageName = "@delegate/studio-checks" as const;

export function areChecksReady(): boolean {
  return true;
}

export { CHECKER_VERSION, createSpecChecker, runStaticChecks } from "./checker/checker";
export { createPublishGate, GATE_VERSION, type PublishGateOptions } from "./gate/gate";
export { STATIC_CHECK_IDS, STATIC_CHECKS, type StaticCheckId } from "./checks";
export { parseHtmlDocument, type HtmlDocument, type HtmlElement } from "./html/document";
export { decodeEntities, tokenizeHtml, type HtmlToken } from "./html/tokenizer";
export { foldText, hiddenCharacters, plainFold, skeleton, unicodeHost } from "./text/fold";
export {
  classifyFieldLabel,
  findSensitiveRequest,
  type FieldKind,
  type FieldMatch,
} from "./text/terms";
export {
  createBrandIndex,
  DEFAULT_BRANDS,
  isShortener,
  URL_SHORTENERS,
  type Brand,
  type BrandIndex,
} from "./text/brands";
export { contrastRatio, parseColour } from "./checks/a11y";
