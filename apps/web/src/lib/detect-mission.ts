export type DetectedMission =
  | {
      kind: "company";
      label: "Company X-ray + AI Automation Audit";
      missionIds: readonly ["company-xray", "automation-audit"];
      target: string;
      url: string;
    }
  | {
      kind: "repo";
      label: "Repo X-ray";
      missionIds: readonly ["repo-xray"];
      target: string;
      url: string;
    }
  | {
      kind: "goal";
      label: "Custom goal";
      missionIds: readonly ["custom-goal"];
      target: string;
    };

export type DetectedKind = DetectedMission["kind"];

export interface BuildDetection {
  kind: "build";
  label: "Build";
  missionIds: readonly ["studio"];
  target: string;
}

export type AnyDetectedMission = DetectedMission | BuildDetection;

const BUILD_NOUN =
  "(?:web ?sites?|sites?|landing pages?|home ?pages?|portfolio|web ?apps?|apps?|tracker|dashboard|docs site|documentation site|directory|intake form|booking page|one-pager)";
const BUILDER_VERB =
  "(?:build|make|create|design|generate|launch|spin up|set up|put together|mock up)";
const BUILD_RULES: readonly RegExp[] = [
  new RegExp(
    `\\b${BUILDER_VERB}\\b(?:\\s+(?:me|us))?\\s+(?:a|an|my|our|the|new|some)\\b[^.?!]{0,40}?\\b${BUILD_NOUN}\\b`,
    "i",
  ),
  new RegExp(
    `^(?:a|an)\\s+(?:[\\w-]+\\s+){0,3}?${BUILD_NOUN}\\s+(?:for|that|with|to|where)\\b`,
    "i",
  ),
  /\b(?:dashboard|docs|tracker|landing page|website)\s+for\b/i,
];
const NOT_A_BUILD =
  /\b(?:audit|review|analy[sz]e|analysis|teardown|x-?ray|seo|benchmark|contradict|compare|competitive|competitor|kpis?|drop off)\b|\?$/i;

export function isBuildRequest(text: string): boolean {
  return !NOT_A_BUILD.test(text) && BUILD_RULES.some((rule) => rule.test(text));
}

export const MAX_INPUT_LENGTH = 2000;

const HTTP_SCHEME = /^https?:\/\//i;
const ANY_SCHEME = /^[a-z][a-z\d+.-]*:\/\//i;
const HOSTNAME = /^(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+(?:[a-z]{2,63}|xn--[a-z\d-]{2,59})$/;
const GITHUB_HOSTS = new Set(["github.com", "www.github.com"]);
const GITHUB_OWNER = /^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i;
const GITHUB_REPO = /^[\w.-]{1,100}$/;
const GITHUB_RESERVED = new Set([
  "about",
  "apps",
  "collections",
  "customer-stories",
  "enterprise",
  "explore",
  "features",
  "issues",
  "join",
  "login",
  "marketplace",
  "new",
  "notifications",
  "orgs",
  "pricing",
  "pulls",
  "search",
  "security",
  "settings",
  "site",
  "sponsors",
  "team",
  "topics",
  "trending",
]);

function parsePublicUrl(text: string): URL | null {
  if (/\s/.test(text) || text.includes("@")) return null;
  if (ANY_SCHEME.test(text) && !HTTP_SCHEME.test(text)) return null;
  const candidate = HTTP_SCHEME.test(text) ? text : `https://${text}`;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }
  if (url.port !== "" || !HOSTNAME.test(url.hostname)) return null;
  return url;
}

function githubRepo(url: URL): string | null {
  if (!GITHUB_HOSTS.has(url.hostname)) return null;
  const [owner, rawRepo] = url.pathname.split("/").filter((segment) => segment !== "");
  if (owner === undefined || rawRepo === undefined) return null;
  if (GITHUB_RESERVED.has(owner.toLowerCase()) || !GITHUB_OWNER.test(owner)) return null;
  const repo = rawRepo.replace(/\.git$/i, "");
  if (!GITHUB_REPO.test(repo) || repo === "." || repo === "..") return null;
  return `${owner}/${repo}`;
}

function isGithubHostPrefix(url: URL): boolean {
  return (
    url.pathname === "/" &&
    [...GITHUB_HOSTS].some((host) => host !== url.hostname && host.startsWith(url.hostname))
  );
}

function isIncompleteRepo(url: URL): boolean {
  if (isGithubHostPrefix(url)) return true;
  if (!GITHUB_HOSTS.has(url.hostname)) return false;
  const segments = url.pathname.split("/").filter((segment) => segment !== "");
  if (segments.length === 0) return true;
  const [owner] = segments;
  return (
    segments.length === 1 &&
    owner !== undefined &&
    GITHUB_OWNER.test(owner) &&
    !GITHUB_RESERVED.has(owner.toLowerCase())
  );
}

export function awaitsRepo(raw: string): boolean {
  const text = raw.trim().slice(0, MAX_INPUT_LENGTH);
  if (text === "") return false;
  const url = parsePublicUrl(text);
  return url !== null && isIncompleteRepo(url);
}

function companyUrl(url: URL): string {
  const path = url.pathname === "/" ? "" : url.pathname.replace(/\/+$/, "");
  return `${url.protocol}//${url.hostname}${path}`;
}

export function detectMission(raw: string): DetectedMission | null;
export function detectMission(raw: string, options: { studio: boolean }): AnyDetectedMission | null;
export function detectMission(
  raw: string,
  options: { studio: boolean } = { studio: false },
): AnyDetectedMission | null {
  const detected = detectRun(raw);
  if (detected?.kind !== "goal" || !options.studio) return detected;
  const text = raw.trim().slice(0, MAX_INPUT_LENGTH);
  return isBuildRequest(text)
    ? { kind: "build", label: "Build", missionIds: ["studio"], target: text }
    : detected;
}

function detectRun(raw: string): DetectedMission | null {
  const text = raw.trim().slice(0, MAX_INPUT_LENGTH);
  if (text === "") return null;

  const url = parsePublicUrl(text);
  if (url !== null) {
    if (isIncompleteRepo(url)) return null;
    const repo = githubRepo(url);
    if (repo !== null) {
      return {
        kind: "repo",
        label: "Repo X-ray",
        missionIds: ["repo-xray"],
        target: repo,
        url: `https://github.com/${repo}`,
      };
    }
    return {
      kind: "company",
      label: "Company X-ray + AI Automation Audit",
      missionIds: ["company-xray", "automation-audit"],
      target: url.hostname.replace(/^www\./, ""),
      url: companyUrl(url),
    };
  }

  return {
    kind: "goal",
    label: "Custom goal",
    missionIds: ["custom-goal"],
    target: text.replace(/\s+/g, " "),
  };
}
