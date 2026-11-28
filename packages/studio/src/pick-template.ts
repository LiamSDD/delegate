import { type BuildBrief } from "./build-from";
import { type CodeTemplateId } from "./code";

export interface TemplatePick {
  templateId: CodeTemplateId;
  reason: string;
}

interface TemplateRule {
  templateId: CodeTemplateId;
  reason: string;
  matches: (text: string, envNames: readonly string[]) => boolean;
}

const EXTENSION = /\b(?:extensions?|chrome|firefox|browser add-ons?)\b/;
const CLI = /\b(?:cli|command[- ]line|terminal tools?)\b/;
const API = /\b(?:apis?|webhooks?|endpoints?|integration services?|backends?)\b/;
const HAS_PAGES = /\b(?:pages?|dashboards?|sites?)\b/;
const FULL_STACK =
  /\b(?:sign[- ]?ins?|log[- ]?ins?|accounts?|payments?|stripe|databases?|users|saas)\b/;
const SERVER = /\b(?:servers?|ssr|seo)\b/;

const RULES: readonly TemplateRule[] = [
  {
    templateId: "browser-extension",
    reason: "mentions a browser extension",
    matches: (text) => EXTENSION.test(text),
  },
  {
    templateId: "node-cli",
    reason: "mentions a command-line tool",
    matches: (text) => CLI.test(text),
  },
  {
    templateId: "node-api",
    reason: "mentions an API or a backend with no pages",
    matches: (text) => API.test(text) && !HAS_PAGES.test(text),
  },
  {
    templateId: "next-fullstack",
    reason: "mentions sign-in, accounts, payments or a database",
    matches: (text) => FULL_STACK.test(text),
  },
  {
    templateId: "next-fullstack",
    reason: "names integrations that need their own keys",
    matches: (_text, envNames) => envNames.length > 0,
  },
  {
    templateId: "next-app",
    reason: "mentions server rendering or SEO",
    matches: (text) => SERVER.test(text),
  },
];

const DEFAULT_PICK: TemplatePick = {
  templateId: "vite-react",
  reason: "a browser-only app is enough",
};

const FALLBACK_ORDER: readonly CodeTemplateId[] = ["next-app", "vite-react"];

export function pickTemplate(
  brief: Pick<BuildBrief, "brief" | "envNames">,
  allowed: readonly CodeTemplateId[],
): TemplatePick {
  if (allowed.length === 0) throw new RangeError("No code template is allowed for this build");
  const text = brief.brief.toLowerCase();
  const rule = RULES.find((entry) => entry.matches(text, brief.envNames));
  const picked: TemplatePick =
    rule === undefined ? DEFAULT_PICK : { templateId: rule.templateId, reason: rule.reason };
  if (allowed.includes(picked.templateId)) return picked;
  const fallback =
    [...FALLBACK_ORDER, ...allowed].find((id) => allowed.includes(id)) ?? picked.templateId;
  return {
    templateId: fallback,
    reason: `${picked.reason}; ${picked.templateId} is not available for this build, so ${fallback} is used`,
  };
}
