import { BANNED_COPY_PATTERNS, type CheckResult, type UnsupportedFeature } from "@delegate/studio";

import { type CheckContext, type DatasetColumnText, type SlotText } from "../checker/context";
import { emit, plural, quote, type Finding } from "../checker/results";

const PROOF_PROBES = ["Trusted by 500 families", "98% satisfaction", "99.9% uptime"];

function isProofPattern(pattern: RegExp): boolean {
  return PROOF_PROBES.some((probe) => pattern.test(`${probe} `));
}

export const PLACEHOLDER_PATTERNS: readonly RegExp[] = [
  ...BANNED_COPY_PATTERNS.filter((pattern) => !isProofPattern(pattern)),
  /\blorem\b|\bipsum dolor\b|\bdolor sit amet\b/i,
  /\{\{[^}]{0,40}\}\}|\$\{[^}]{0,40}\}|%%[A-Z_]{2,30}%%/,
  /\[(?:your|company|business|name|city|phone|email|address|product)[^\]]{0,30}\]/i,
  /<(?:your|insert|company|name)[^>]{0,30}>/i,
  /\b(?:TODO|TBD|FIXME|XXX)\b/,
  /\b(?:placeholder text|sample text|dummy text|text goes here|content goes here|insert (?:text|copy|image) here|add (?:your )?text here)\b/i,
  /\byour (?:company|business|brand|product|site|website|app) name\b/i,
  /\b(?:acme (?:corp|inc|co)|example (?:inc|corp|ltd))\b/i,
  /\b(?:john|jane) doe\b/i,
  /\b555-01\d\d\b/,
];

export const PROOF_PATTERNS: readonly RegExp[] = [
  ...BANNED_COPY_PATTERNS.filter(isProofPattern),
  /\b(?:trusted|used|loved|chosen|relied on|backed) by (?:over |more than |nearly )?\d[\d,.]*\s*(?:k|m|million|thousand)?\+?/i,
  /\b\d{1,3}(?:\.\d+)?\s?% (?:of (?:our )?(?:customers|clients|users|owners|patients|students)|satisfaction|uptime|success rate|recommend|would recommend)/i,
  /\b(?:over |more than )?\d[\d,.]*\+? (?:happy|satisfied|delighted|five-star|5-star) (?:customers|clients|users|reviews|families|owners|dogs|pets)/i,
  /\b(?:award[- ]winning|#1 rated|number one rated|no\.? ?1 rated|best[- ]rated|top[- ]rated|highest[- ]rated)\b/i,
  /\brated (?:\d(?:\.\d)?|five|four) (?:out of (?:5|five)|\/ ?5|stars?)\b/i,
  /\b[45](?:\.\d)? ?(?:\/ ?5|stars?) (?:on|from|across) (?:google|trustpilot|yelp|\d)/i,
  /★{3,}|⭐{3,}/u,
  /\b(?:as (?:seen|featured) (?:on|in)|featured in|as heard on)\b/i,
];

function firstMatch(patterns: readonly RegExp[], text: string): string | null {
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (match !== null) return match[0];
  }
  return null;
}

function isProse(text: SlotText): boolean {
  return text.kind === "text" || text.kind === "longtext";
}

function datasetMatch(
  column: DatasetColumnText,
  patterns: readonly RegExp[],
): { row: number; match: string } | null {
  for (const pattern of patterns) {
    const flags = pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`;
    const global = new RegExp(pattern.source, flags);
    const match = global.exec(column.joined);
    if (match === null) continue;
    let row = 1;
    for (
      let at = column.joined.indexOf("\n");
      at !== -1 && at < match.index;
      at = column.joined.indexOf("\n", at + 1)
    )
      row += 1;
    return { row, match: match[0] };
  }
  return null;
}

export function contentPlaceholders(context: CheckContext): CheckResult[] {
  const title = "No placeholder text is left";
  const findings: Finding[] = [];
  let scanned = 0;
  for (const text of context.slotTexts) {
    if (!isProse(text)) continue;
    scanned += 1;
    const match = firstMatch(PLACEHOLDER_PATTERNS, text.text);
    if (match === null) continue;
    const location = { pageId: text.pageId, blockId: text.blockId };
    findings.push({
      status: "fail",
      evidence: `${context.describe(location)}, ${text.label.toLowerCase()} still says ${quote(match, 50)}.`,
      ...location,
      slot: text.slot,
      measured: match,
      fixable: context.refillable(location, text.slot),
    });
  }
  for (const text of context.looseTexts) {
    scanned += 1;
    const match = firstMatch(PLACEHOLDER_PATTERNS, text.text);
    if (match !== null)
      findings.push({
        status: text.origin === "dataset" ? "warn" : "fail",
        evidence: `${text.where[0]?.toUpperCase() ?? ""}${text.where.slice(1)} still says ${quote(match, 50)}.`,
        pageId: text.pageId,
        measured: match,
      });
  }
  for (const column of context.datasetColumns) {
    scanned += 1;
    const found = datasetMatch(column, PLACEHOLDER_PATTERNS);
    if (found !== null)
      findings.push({
        status: "warn",
        evidence: `Row ${String(found.row)} of the ${quote(column.column, 30)} column in ${column.datasetName} says ${quote(found.match, 40)}; it is shown on the site as it is.`,
        measured: found.match,
      });
  }
  return emit("content.placeholders", title, findings, {
    status: "pass",
    evidence: `${plural(scanned, "piece of text", "pieces of text")} checked; none is lorem ipsum, a template marker or a "your name here" gap.`,
    measured: 0,
  });
}

function visualBudget(text: SlotText): number {
  const name = text.field ?? text.slot;
  let budget = text.kind === "longtext" ? 600 : 160;
  if (text.field === null && /(?:cta|submit|button|action)(?:label)?$|label$/i.test(name))
    budget = 32;
  else if (/^(?:label|question)$/i.test(name)) budget = 80;
  else if (/headline|heading|title|name/i.test(name)) budget = 90;
  return text.maxChars === undefined ? budget : Math.min(budget, text.maxChars);
}

function longestRun(text: string): string {
  let longest = "";
  for (const word of text.split(/\s+/)) {
    if (/^(?:https?:\/\/|mailto:|tel:|www\.)|@/.test(word)) continue;
    if (word.length > longest.length) longest = word;
  }
  return longest;
}

function longRun(text: string, limit: number): string | null {
  let start = 0;
  for (let index = 0; index <= text.length; index += 1) {
    const code = index === text.length ? 0x20 : text.charCodeAt(index);
    if (code === 0x20 || code === 0x0a || code === 0x09 || code === 0x0d) {
      if (index - start >= limit) return text.slice(start, index);
      start = index + 1;
    }
  }
  return null;
}

export function contentOverflow(context: CheckContext): CheckResult[] {
  const title = "Text fits its space on a phone";
  const findings: Finding[] = [];
  let longestSeen = 0;
  for (const text of context.slotTexts) {
    if (!isProse(text)) continue;
    const location = { pageId: text.pageId, blockId: text.blockId };
    const status = text.source === "user" ? "warn" : "fail";
    const fixable = context.refillable(location, text.slot);
    const budget = visualBudget(text);
    const run = longestRun(text.text);
    longestSeen = Math.max(longestSeen, run.length);
    const runBudget = text.kind === "longtext" ? 40 : 28;
    if (
      text.text.length > budget &&
      (text.maxChars === undefined || text.text.length <= text.maxChars)
    )
      findings.push({
        status,
        evidence: `${context.describe(location)}, ${text.label.toLowerCase()} is ${String(text.text.length)} characters; this space holds about ${String(budget)} before it wraps badly on a phone.`,
        ...location,
        slot: text.slot,
        measured: text.text.length,
        fixable,
      });
    else if (run.length > runBudget)
      findings.push({
        status,
        evidence: `${context.describe(location)}, ${text.label.toLowerCase()} has the unbroken ${String(run.length)}-character word ${quote(run, 40)}, which runs off a 320 px screen.`,
        ...location,
        slot: text.slot,
        measured: run.length,
        fixable,
      });
    else if (text.kind === "text" && text.text.trim().includes("\n"))
      findings.push({
        status: "warn",
        evidence: `${context.describe(location)}, ${text.label.toLowerCase()} is a one-line space but has line breaks in it.`,
        ...location,
        slot: text.slot,
        fixable,
      });
  }
  for (const column of context.datasetColumns) {
    const long = longRun(column.joined, 48);
    if (long !== null)
      findings.push({
        status: "warn",
        evidence: `A cell in the ${quote(column.column, 30)} column of ${column.datasetName} holds a ${String(long.length)}-character word; the table will scroll sideways on a phone.`,
        measured: long.length,
      });
  }
  return emit("content.overflow", title, findings, {
    status: "pass",
    evidence: `Every text fits the space its block gives it; the longest unbroken word is ${String(longestSeen)} characters.`,
    measured: longestSeen,
  });
}

export function contentSampleLabelled(context: CheckContext): CheckResult[] {
  const title = "Sample content is labelled";
  const findings: Finding[] = [];
  let proof = 0;
  const markers = context.pages.some((page) =>
    page.doc.elements.some((element) => page.doc.attr(element, "data-block") !== null),
  );
  for (const view of context.blocks) {
    const mayBeSample =
      view.definition?.mayBeSample === true || view.definition?.family === "proof";
    if (!mayBeSample) continue;
    proof += 1;
    const location = { pageId: view.page.id, blockId: view.block.id };
    if (view.block.source === "user") continue;
    if (view.block.sample !== true) {
      findings.push({
        status: "fail",
        evidence: `${context.describe(location)}, the ${(view.definition?.title ?? view.block.type).toLowerCase()} were not written by you and are not marked as sample content. Replace them with real ones or keep the sample label.`,
        ...location,
        fixable: false,
      });
      continue;
    }
    if (!markers) continue;
    const page = context.pages.find((candidate) => candidate.pageId === view.page.id);
    const element = page?.doc.elements.find(
      (candidate) =>
        page.doc.attr(candidate, "data-block") !== null &&
        (page.doc.attr(candidate, "data-block-id") ?? page.doc.attr(candidate, "id")) ===
          view.block.id,
    );
    if (
      page !== undefined &&
      element !== undefined &&
      page.doc.attr(element, "data-sample") !== "true"
    )
      findings.push({
        status: "fail",
        evidence: `${context.describe(location)}, the block is sample content but the page does not label it as such.`,
        ...location,
        fixable: false,
      });
  }
  return emit("content.sample-labelled", title, findings, {
    status: "pass",
    evidence:
      proof === 0
        ? "No testimonials, reviews or other proof blocks on the site."
        : `${plural(proof, "proof block")}: each one is your own or is labelled as sample content on the page.`,
    measured: proof,
  });
}

export function contentInventedProof(context: CheckContext): CheckResult[] {
  const title = "No made-up statistics or endorsements";
  const findings: Finding[] = [];
  let scanned = 0;
  for (const text of context.slotTexts) {
    if (!isProse(text)) continue;
    scanned += 1;
    const match = firstMatch(PROOF_PATTERNS, text.text);
    if (match === null || text.sample) continue;
    const location = { pageId: text.pageId, blockId: text.blockId };
    if (text.source === "user")
      findings.push({
        status: "warn",
        evidence: `${context.describe(location)}, you wrote ${quote(match, 50)}. Make sure you can back it up before you publish.`,
        ...location,
        slot: text.slot,
        measured: match,
      });
    else
      findings.push({
        status: "fail",
        evidence: `${context.describe(location)}, ${quote(match, 50)} is a claim nobody gave Delegate. Delegate does not invent numbers, ratings or endorsements.`,
        ...location,
        slot: text.slot,
        measured: match,
        fixable: context.refillable(location, text.slot),
      });
  }
  for (const text of context.looseTexts) {
    if (text.origin !== "spec") continue;
    scanned += 1;
    const match = firstMatch(PROOF_PATTERNS, text.text);
    if (match !== null)
      findings.push({
        status: "fail",
        evidence: `${text.where[0]?.toUpperCase() ?? ""}${text.where.slice(1)} claims ${quote(match, 50)}, which nobody gave Delegate.`,
        pageId: text.pageId,
        measured: match,
      });
  }
  return emit("content.invented-proof", title, findings, {
    status: "pass",
    evidence: `${plural(scanned, "piece of text", "pieces of text")} checked; no unlabelled ratings, customer counts, percentages or "as seen in" claims.`,
    measured: 0,
  });
}

const CLAIM_STOP_WORDS: ReadonlySet<string> = new Set(
  "a an and are as at be by can for from get has have in into is it its of on or our so that the their them they this to up us we with you your will would should could want wants need needs like also each every own".split(
    " ",
  ),
);

export const FEATURE_CLAIMS: Readonly<Partial<Record<UnsupportedFeature, readonly RegExp[]>>> = {
  accounts: [
    /\b(?:log ?in|sign ?in|sign ?up)\b/i,
    /\b(?:your|my|customer|client|member) (?:account|portal|dashboard|profile)s?\b/i,
    /\bcreate an account\b/i,
  ],
  payments: [
    /\b(?:pay (?:now|online|securely)|checkout|buy now|add to (?:cart|basket)|secure payment)\b/i,
  ],
  "server-database": [
    /\b(?:live|real[- ]time) (?:status|data|updates?|tracking|availability)\b/i,
    /\btrack (?:your|an|the) (?:order|delivery|booking|shipment)s?\b/i,
    /\bcheck (?:your |the )?(?:order |delivery |booking )?status\b/i,
  ],
  "custom-backend": [/\b(?:live|real[- ]time) (?:status|data|updates?|tracking)\b/i],
  "file-uploads": [/\bupload (?:your |a |the )?(?:files?|documents?|photos?|images?|cv|resume)\b/i],
  "multi-user": [/\binvite (?:your )?(?:team|colleagues|members)\b/i],
  "email-sending": [
    /\b(?:we(?:'ll| will) (?:e-?mail|send) you|automatic(?:ally)? e-?mail|e-?mail confirmation)\b/i,
  ],
  "native-app": [/\b(?:download (?:our|the) app|app store|google play)\b/i],
};

function claimWords(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length >= 3 && !CLAIM_STOP_WORDS.has(word));
}

export function claimPhrases(text: string): string[] {
  const words = claimWords(text);
  const phrases: string[] = [];
  for (let index = 0; index + 1 < words.length; index += 1)
    phrases.push(`${words[index] ?? ""} ${words[index + 1] ?? ""}`);
  return [...new Set(phrases)];
}

export function unsupportedClaim(
  item: { feature: UnsupportedFeature; text: string },
  text: string,
): string | null {
  for (const pattern of FEATURE_CLAIMS[item.feature] ?? []) {
    const match = pattern.exec(text);
    if (match !== null) return match[0];
  }
  const joined = ` ${claimWords(text).join(" ")} `;
  for (const phrase of claimPhrases(item.text)) if (joined.includes(` ${phrase} `)) return phrase;
  return null;
}

export function contentClaimsScope(context: CheckContext): CheckResult[] {
  const title = "No copy promises what was not built";
  const unsupported = context.spec.unsupported;
  const findings: Finding[] = [];
  let scanned = 0;
  for (const text of context.slotTexts) {
    if (!isProse(text)) continue;
    scanned += 1;
    for (const item of unsupported) {
      const match = unsupportedClaim(item, text.text);
      if (match === null) continue;
      const location = { pageId: text.pageId, blockId: text.blockId };
      const what = `${context.describe(location)}, ${text.label.toLowerCase()} says ${quote(match, 50)}, but ${quote(item.text, 60)} was not built.`;
      findings.push(
        text.source === "user"
          ? {
              status: "warn",
              evidence: `${what} Visitors may expect it to work.`,
              ...location,
              slot: text.slot,
              measured: match,
            }
          : {
              status: "fail",
              evidence: `${what} The copy must not offer it.`,
              ...location,
              slot: text.slot,
              measured: match,
              fixable: context.refillable(location, text.slot),
            },
      );
      break;
    }
  }
  return emit("content.claims-scope", title, findings, {
    status: "pass",
    evidence:
      unsupported.length === 0
        ? "Nothing was left out of this build, so no copy can promise it."
        : `${plural(scanned, "piece of text", "pieces of text")} checked against ${plural(unsupported.length, "feature")} that were not built; none offers them.`,
    measured: 0,
  });
}
