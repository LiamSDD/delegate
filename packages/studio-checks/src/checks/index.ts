import { BROWSER_CHECK_IDS, CHECK_IDS, type CheckId, type CheckResult } from "@delegate/studio";

import { type CheckContext } from "../checker/context";
import { a11yAltText, a11yContrast, a11yLabels } from "./a11y";
import { appReferences, appScenarios } from "./app";
import {
  contentClaimsScope,
  contentInventedProof,
  contentOverflow,
  contentPlaceholders,
  contentSampleLabelled,
} from "./content";
import { htmlHeadings, htmlLandmarks, htmlWellformed } from "./html";
import { linksAllowed, linksInternal } from "./links";
import { requirementsCovered } from "./requirements";
import { seoMeta, seoTitlesUnique } from "./seo";
import {
  safetyExecutableSet,
  safetyNoCredentialFields,
  safetyNoExternalFormAction,
  safetyNoRemoteResources,
} from "./safety";
import { compileDeterministic, compileSize, specValid } from "./spec";

export type StaticCheckId = Exclude<
  CheckId,
  "browser.console-errors" | "browser.overflow" | "browser.interactions"
>;

export type StaticCheck = (context: CheckContext) => CheckResult[];

export const STATIC_CHECKS: Readonly<Record<StaticCheckId, StaticCheck>> = {
  "spec.valid": specValid,
  "compile.deterministic": compileDeterministic,
  "compile.size": compileSize,
  "html.wellformed": htmlWellformed,
  "html.headings": htmlHeadings,
  "html.landmarks": htmlLandmarks,
  "links.internal": linksInternal,
  "links.allowed": linksAllowed,
  "a11y.labels": a11yLabels,
  "a11y.alt-text": a11yAltText,
  "a11y.contrast": a11yContrast,
  "content.placeholders": contentPlaceholders,
  "content.overflow": contentOverflow,
  "content.sample-labelled": contentSampleLabelled,
  "content.invented-proof": contentInventedProof,
  "content.claims-scope": contentClaimsScope,
  "seo.meta": seoMeta,
  "seo.titles-unique": seoTitlesUnique,
  "requirements.covered": requirementsCovered,
  "safety.executable-set": safetyExecutableSet,
  "safety.no-remote-resources": safetyNoRemoteResources,
  "safety.no-credential-fields": safetyNoCredentialFields,
  "safety.no-external-form-action": safetyNoExternalFormAction,
  "app.references": appReferences,
  "app.scenarios": appScenarios,
};

export const STATIC_CHECK_IDS: readonly StaticCheckId[] = CHECK_IDS.filter(
  (id): id is StaticCheckId => !BROWSER_CHECK_IDS.includes(id),
);
