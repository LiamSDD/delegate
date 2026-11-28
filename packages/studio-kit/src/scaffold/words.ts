import {
  parseStudioLink,
  type Archetype,
  type RequirementKind,
  type UnsupportedFeature,
  type UnsupportedRequest,
} from "@delegate/studio";

export const ARCHETYPE_RULES: readonly (readonly [Archetype, RegExp])[] = [
  [
    "docs",
    /\b(docs|documentation|api reference|developer guide|knowledge base|handbook|manual|user guide|help cent(?:er|re))\b/i,
  ],
  [
    "dashboard",
    /\b(dashboards?|csv|spreadsheets?|charts?|graphs?|metrics|kpis?|analytics|visuali[sz]e|visuali[sz]ation)\b/i,
  ],
  [
    "tracker",
    /\b(trackers?|tracking|track my|habits?|log ?book|to-?do|kanban|task list|planner|budget|expenses?|workouts?|reading list)\b/i,
  ],
  [
    "intake",
    /\b(intake|application form|apply online|questionnaire|survey|registration form|enquiry form|inquiry form|rsvp)\b/i,
  ],
  ["directory", /\b(directory|listings?|catalog(?:ue)?|database of|list of local|finder)\b/i],
  ["portfolio", /\b(portfolio|my work|showcase|cv|résumé|resume|personal (?:site|website))\b/i],
  [
    "landing",
    /\b(landing page|one-? ?pager|one page|single page|coming soon|waitlist|launch page)\b/i,
  ],
  [
    "business",
    /\b(business|shop|store|studio|agency|restaurant|caf[eé]|bakery|salon|clinic|practice|firm|consultancy|company|services|website for my)\b/i,
  ],
];

export function detectArchetypeFromWords(brief: string): Archetype {
  return ARCHETYPE_RULES.find(([, pattern]) => pattern.test(brief))?.[0] ?? "landing";
}

export const REQUIREMENT_RULES: readonly (readonly [RequirementKind, RegExp])[] = [
  [
    "booking",
    /\b(bookings?|book (?:a|an|online|now|your|me)|appointments?|reserv(?:e|ation|ations)|schedule a)\b/i,
  ],
  [
    "contact",
    /\b(contact|get in touch|enquir(?:y|ies)|inquir(?:y|ies)|message (?:me|us)|e-?mail (?:me|us))\b/i,
  ],
  ["pricing", /\b(pric(?:e|es|ing)|plans|rates|fees|cost)\b/i],
  ["services", /\b(services?|what (?:i|we) offer|offerings?)\b/i],
  ["testimonials", /\b(testimonials?|reviews?|what (?:clients|customers) say)\b/i],
  ["faq", /\b(faqs?|questions)\b/i],
  ["about", /\b(about (?:me|us)|our story|my story|who (?:i am|we are))\b/i],
  ["team", /\b(team|staff|our people)\b/i],
  ["gallery", /\b(gallery|showcase|case studies|projects|my work)\b/i],
  ["articles", /\b(blog|articles?|posts|news|updates|journal)\b/i],
  ["signup", /\b(sign ?up|newsletter|waitlist|wait list|mailing list|subscribe|join the list)\b/i],
  ["docs", /\b(docs|documentation|guides?|api|reference|tutorials?)\b/i],
  ["search", /\b(search|filter|find)\b/i],
  ["data-table", /\b(table|csv|spreadsheet|rows)\b/i],
  ["chart", /\b(charts?|graphs?|visuali[sz]e|trends?|dashboards?)\b/i],
  ["tracker", /\b(track(?:er|ing)?|habits?|log|to-?do|tasks?|expenses?|budget)\b/i],
  ["board", /\b(kanban|board|pipeline|stages)\b/i],
  ["calendar", /\b(calendar|events?|dates|deadlines?|schedule)\b/i],
  [
    "assistant",
    /\b(assistant|chat ?bot|chat with|ask (?:a )?questions? about|answers? questions)\b/i,
  ],
  ["ai-feature", /\b(ai|summari[sz]e|summar(?:y|ies)|classif(?:y|ies)|draft|extract|generate)\b/i],
];

export const REQUIREMENT_LABELS: Readonly<Record<RequirementKind, string>> = {
  hero: "An opening section that says what this is",
  about: "An introduction",
  services: "What is on offer",
  pricing: "Prices",
  testimonials: "What customers say",
  faq: "Answers to common questions",
  contact: "A way to get in touch",
  booking: "Booking requests",
  gallery: "A showcase of work",
  team: "The people behind it",
  articles: "Articles or news",
  docs: "Documentation",
  search: "Search",
  signup: "A sign-up form",
  "data-table": "A table of the data",
  chart: "Charts",
  tracker: "Something to keep track with",
  board: "A board with stages",
  calendar: "A calendar",
  assistant: "An assistant that answers questions",
  "ai-feature": "An AI feature",
  "multi-page": "Several pages",
  other: "Other",
};

const UNSUPPORTED_RULES: readonly (readonly [UnsupportedFeature, RegExp, string])[] = [
  [
    "brand-clone",
    /\b(?:clone|copy) of\b|\b(?:just )?like (?:amazon|facebook|airbnb|uber|netflix|instagram|twitter|tiktok|google|apple)\b/i,
    "An original design of your own; Studio does not copy another brand.",
  ],
  [
    "accounts",
    /\b(log ?ins?|sign ?in|user accounts?|accounts|members? area|membership|user profiles?|passwords?)\b/i,
    "Visitors use the site without an account. The experimental code tier can build sign-in.",
  ],
  [
    "payments",
    /\b(payments?|pay online|checkout|stripe|paypal|take money|card payments?|e-?commerce|online shop|shopping cart|sell (?:online|products|tickets))\b/i,
    "Prices are shown and visitors send a request; payment happens outside the site.",
  ],
  [
    "server-database",
    /\b(database|server storage|store (?:the )?data on (?:a|the) server|sync(?:ed|s)? across devices)\b/i,
    "Rows are kept in each visitor's own browser.",
  ],
  [
    "file-uploads",
    /\b(uploads?|attachments?|photo gallery|image gallery|photos|pictures|images)\b/i,
    "Work is described in words and drawn shapes; add your photos to the exported files yourself.",
  ],
  [
    "multi-user",
    /\b(multi-?user|multiple users|collaborat\w*|real-?time|shared with (?:my )?team|chat between)\b/i,
    "Each visitor's copy is their own; there is no shared live data.",
  ],
  [
    "custom-backend",
    /\b(backend|server-side|webhooks?|cron jobs?|send sms|text messages|integrat(?:e|ion) with)\b/i,
    "The site is static: forms hand off by e-mail and AI features go through Delegate's gateway.",
  ],
  [
    "third-party-scripts",
    /\b(google analytics|analytics script|tracking pixel|facebook pixel|embed(?:ded)?|youtube|google maps|map embed|widgets?|intercom|hotjar)\b/i,
    "No outside scripts are loaded; links to other sites are plain links.",
  ],
  [
    "email-sending",
    /\b(send (?:out )?e-?mails?|e-?mail notifications?|automatic(?:ally)? e-?mail|mailchimp|reminders? by e-?mail)\b/i,
    "Forms open the visitor's e-mail app with the message filled in.",
  ],
  [
    "native-app",
    /\b(ios|android|iphone app|mobile app|app store|play store|native app)\b/i,
    "A web site that works well on any phone.",
  ],
  [
    "custom-code",
    /\b(custom (?:code|javascript|js|css|html)|my own (?:code|script)|react|vue|angular|svelte|wordpress plugin)\b/i,
    "Studio builds from its own blocks; the experimental code tier writes code.",
  ],
];

export function cleanBrief(brief: string): string {
  let out = "";
  for (const char of brief) {
    const code = char.codePointAt(0) ?? 0;
    const invisible =
      code < 0x20 ||
      code === 0x7f ||
      (code >= 0x200b && code <= 0x200f) ||
      (code >= 0x2028 && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069) ||
      code === 0xfeff;
    out += invisible ? " " : char;
  }
  return out.replace(/\s+/g, " ").trim();
}

export function sentenceCase(text: string): string {
  const trimmed = text.trim();
  if (trimmed === "") return trimmed;
  const first = Array.from(trimmed)[0] ?? "";
  return `${first.toUpperCase()}${trimmed.slice(first.length)}`;
}

export function clip(text: string, max: number): string {
  const chars = Array.from(text.trim());
  if (chars.length <= max) return text.trim();
  const cut = chars.slice(0, max - 1).join("");
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:.-]+$/, "")}…`;
}

export function clauses(brief: string): string[] {
  return brief
    .split(/[,.;:!?()]|\band\b|\bwith\b|\bplus\b|\bthat\b|\bwhere\b|\bso\b/i)
    .map((part) => part.trim())
    .filter((part) => part.length > 1);
}

export function clauseFor(brief: string, pattern: RegExp): string | null {
  const found = clauses(brief).find((part) => pattern.test(part));
  return found === undefined
    ? null
    : clip(found.replace(/^(?:an?|the|some|my|our|a few)\s+/i, ""), 120);
}

const LEAD_FILLER =
  /^(?:(?:please|hi|hey|i (?:want|need|would like)(?: to have)?|we (?:want|need)|can you|could you|build(?: me)?|make(?: me)?|create(?: me)?|design(?: me)?|give me|set up|i'd like)\s+)*(?:(?:an?|the|my|our|some)\s+)?/i;
const KIND_WORDS =
  "(?:simple |small |clean |modern |minimal |nice |beautiful |quick |little )?(?:landing page|one-? ?pager|web ?site|site|web page|page|web app|app|application|tool|tracker|dashboard|docs|documentation|api docs|portfolio|directory|form|intake form|blog|guide|handbook|catalogue|catalog)";
const FOR_PATTERN = new RegExp(
  `^${KIND_WORDS}\\s+(?:for|about|of)\\s+(?:my|our|the|a|an)?\\s*(.+)$`,
  "i",
);
const STOP =
  /\s+(?:with|that|where|which|so|to|where|including|plus|and (?:a|an|some)|using|on which)\s+.*$/i;
const GENERIC_TAIL = /\s+(?:business|company|startup)(?=\s+(?:in|for|near|around)\b)/i;

function nameFromSubject(subject: string): string {
  return sentenceCase(
    subject
      .replace(STOP, "")
      .replace(GENERIC_TAIL, "")
      .replace(/[\s,.;:!-]+$/, ""),
  );
}

export function subjectOf(brief: string): string {
  const stripped = brief.replace(LEAD_FILLER, "");
  const match = FOR_PATTERN.exec(stripped);
  const subject =
    (match?.[1] ?? stripped).split(
      /[,;.!?]|\s+(?:with|that|where|which|so that|including|plus)\s+/i,
    )[0] ?? "";
  return subject.trim();
}

const SUFFIXES: Partial<Record<Archetype, string>> = {
  docs: "docs",
  dashboard: "dashboard",
  tracker: "tracker",
};

export function projectNameFromWords(brief: string, archetype: Archetype): string {
  const quoted = /["“‘]([^"”’]{2,60})["”’]/.exec(brief);
  if (quoted?.[1] !== undefined) return clip(quoted[1], 60);
  const called =
    /\b(?:called|named)\s+([A-Z0-9][\w&'’.-]*(?:\s+(?:[A-Z0-9&][\w&'’.-]*|of|and|the|&)){0,5})/.exec(
      brief,
    );
  if (called?.[1] !== undefined) return clip(called[1].replace(/\s+(?:of|and|the|&)$/i, ""), 60);
  const stripped = brief.replace(LEAD_FILLER, "");
  const forMatch = FOR_PATTERN.exec(stripped);
  let name: string;
  if (forMatch?.[1] !== undefined) {
    name = nameFromSubject(
      forMatch[1]
        .replace(/\b(?:csv|data|spreadsheet|file)s?\b/gi, " ")
        .replace(/\s+/g, " ")
        .trim(),
    );
    const suffix = SUFFIXES[archetype];
    const api = archetype === "docs" && /\bapi\b/i.test(brief) ? "API docs" : suffix;
    if (
      api !== undefined &&
      name !== "" &&
      !new RegExp(`\\b${api.split(" ").pop() ?? ""}\\b`, "i").test(name)
    )
      name = `${name} ${api}`;
  } else name = nameFromSubject(stripped);
  name = name.replace(/\s+/g, " ").trim();
  if (name === "" || name.length < 2)
    name = {
      landing: "My site",
      business: "My business",
      portfolio: "My portfolio",
      docs: "Documentation",
      dashboard: "Dashboard",
      tracker: "Tracker",
      directory: "Directory",
      intake: "Application form",
    }[archetype];
  return clip(name, 60);
}

export function placeFromWords(brief: string): string | null {
  const match =
    /\b(?:in|around|across|near|based in|serving)\s+((?:[A-Z][\w'’-]+)(?:\s+(?:upon|on|under|de|la|le)?\s*[A-Z][\w'’-]+){0,2})/.exec(
      brief,
    );
  return match?.[1] === undefined ? null : clip(match[1], 60);
}

export function emailFromWords(brief: string): string | null {
  const match = /[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}/.exec(brief);
  if (match === null) return null;
  const link = `mailto:${match[0]}`;
  return parseStudioLink(link).ok ? link : null;
}

export function phoneFromWords(brief: string): string | null {
  const match = /(?:\+\d{1,3}[\s-]?)?(?:\(?\d{2,5}\)?[\s-]?)\d{3,4}[\s-]?\d{3,4}\b/.exec(brief);
  if (match === null) return null;
  const link = `tel:${match[0].replace(/\s+/g, " ").trim()}`;
  return parseStudioLink(link).ok ? link : null;
}

export interface PricedItem {
  name: string;
  price: string;
}

export function pricesFromWords(brief: string): PricedItem[] {
  const items: PricedItem[] = [];
  const pattern =
    /([A-Za-z][\w' -]{2,40}?)\s+(?:for|at|from|costs?|is|are)\s+([£$€]\s?\d{1,5}(?:[.,]\d{1,2})?(?:\s?(?:per|an?|\/)\s?\w+)?)/gi;
  for (const match of brief.matchAll(pattern)) {
    const name = match[1]?.replace(/^(?:an?|the|and|with|plus|or)\s+/i, "").trim() ?? "";
    const price = match[2]?.trim() ?? "";
    if (name.length >= 3 && price !== "")
      items.push({ name: sentenceCase(clip(name, 60)), price: clip(price, 20) });
    if (items.length >= 8) break;
  }
  return items;
}

export function offeringsFromWords(brief: string): string[] {
  const match =
    /\b(?:offer(?:s|ing)?|services?(?: like| such as| including)?|providing|provides?|selling|sells)\s*:?\s+([^.;!?]+)/i.exec(
      brief,
    );
  if (match?.[1] === undefined) return [];
  return match[1]
    .replace(/\b(?:with|so|where|that)\b.*$/i, "")
    .split(/,|\band\b|\bor\b|\//i)
    .map((part) => part.replace(/^(?:an?|the|some)\s+/i, "").trim())
    .filter((part) => part.length >= 3 && part.length <= 60 && !/[£$€]/.test(part))
    .slice(0, 8)
    .map(sentenceCase);
}

export function detectRequirementKinds(brief: string): RequirementKind[] {
  return REQUIREMENT_RULES.filter(([, pattern]) => pattern.test(brief)).map(([kind]) => kind);
}

export function detectUnsupported(brief: string): UnsupportedRequest[] {
  const found: UnsupportedRequest[] = [];
  for (const [feature, pattern, alternative] of UNSUPPORTED_RULES) {
    if (feature === "accounts" && !pattern.test(brief.replace(/\bsign ?ups?\b/gi, ""))) continue;
    if (!pattern.test(brief)) continue;
    const text = clauseFor(brief, pattern) ?? feature;
    found.push({ feature, text: clip(text, 160), alternative });
  }
  return found;
}

export function toneFromWords(
  brief: string,
  archetype: Archetype,
): "plain" | "warm" | "professional" | "playful" | "technical" {
  if (/\b(fun|playful|kids?|children|games?|party|quirky)\b/i.test(brief)) return "playful";
  if (
    /\b(api|developers?|sdk|cli|technical|engineering|code)\b/i.test(brief) ||
    archetype === "docs"
  )
    return "technical";
  if (
    /\b(law|legal|finance|accounting|consult\w*|clinic|medical|dental|b2b|enterprise|corporate)\b/i.test(
      brief,
    )
  )
    return "professional";
  if (
    /\b(dogs?|cats?|pets?|caf[eé]|coffee|bakery|family|garden|home|community|local|friendly|cosy|cozy|wedding)\b/i.test(
      brief,
    )
  )
    return "warm";
  return "plain";
}

export interface ThemeChoice {
  themeId: string;
  accent: string;
  font?: string;
}

const ARCHETYPE_THEMES: Readonly<Record<Archetype, ThemeChoice>> = {
  landing: { themeId: "paper", accent: "ink" },
  business: { themeId: "linen", accent: "terracotta" },
  portfolio: { themeId: "mono", accent: "black" },
  docs: { themeId: "studio", accent: "blue" },
  dashboard: { themeId: "harbor", accent: "sea" },
  tracker: { themeId: "studio", accent: "teal" },
  directory: { themeId: "paper", accent: "harbor" },
  intake: { themeId: "studio", accent: "blue" },
};

const THEME_RULES: readonly (readonly [RegExp, ThemeChoice])[] = [
  [/\b(dark|night|black background|moody)\b/i, { themeId: "night", accent: "sky" }],
  [
    /\b(dogs?|cats?|pets?|garden(?:ing)?|plants?|nature|eco|green|outdoors?|hiking|farm)\b/i,
    { themeId: "paper", accent: "moss" },
  ],
  [
    /\b(caf[eé]|coffee|bakery|restaurant|food|kitchen|wine|bistro|tea)\b/i,
    { themeId: "linen", accent: "terracotta" },
  ],
  [
    /\b(law|legal|finance|accounting|consult\w*|insurance|b2b)\b/i,
    { themeId: "studio", accent: "graphite" },
  ],
  [/\b(ocean|sea|sailing|surf|beach|water)\b/i, { themeId: "studio", accent: "teal" }],
  [
    /\b(kids?|children|fun|playful|party)\b/i,
    { themeId: "paper", accent: "clay", font: "rounded" },
  ],
  [/\b(wedding|florist|flowers|beauty|salon)\b/i, { themeId: "linen", accent: "rose" }],
];

export function themeFromWords(brief: string, archetype: Archetype): ThemeChoice {
  if (archetype === "dashboard" && !/\b(light|bright|white)\b/i.test(brief))
    return ARCHETYPE_THEMES.dashboard;
  if (archetype === "docs" && /\b(dark|night)\b/i.test(brief))
    return { themeId: "night", accent: "sky" };
  if (archetype === "tracker" && /\bhabits?\b/i.test(brief) && !/\b(light|bright)\b/i.test(brief))
    return { themeId: "forest", accent: "fern" };
  return THEME_RULES.find(([pattern]) => pattern.test(brief))?.[1] ?? ARCHETYPE_THEMES[archetype];
}

export function itemNounFromWords(brief: string, fallback: string): string {
  const of =
    /\b(?:directory|list|guide|catalogue|catalog) of (?:local |the best |all |nearby |independent )?([a-z\u00c0-\u024f][a-z\u00c0-\u024f-]{2,24})/i.exec(
      brief,
    );
  if (of?.[1] !== undefined) {
    const noun = of[1].toLowerCase();
    return noun.endsWith("s") && noun.length > 3 ? noun.slice(0, -1) : noun;
  }
  const match =
    /\b([a-z][a-z-]{2,24})\s+(?:tracker|log|list|directory|planner|board|catalogue|catalog)\b/i.exec(
      brief,
    );
  const noun = match?.[1]?.toLowerCase();
  if (
    noun === undefined ||
    [
      "a",
      "an",
      "the",
      "my",
      "our",
      "simple",
      "small",
      "personal",
      "daily",
      "weekly",
      "little",
    ].includes(noun)
  )
    return fallback;
  return noun.endsWith("s") && noun.length > 3 ? noun.slice(0, -1) : noun;
}
