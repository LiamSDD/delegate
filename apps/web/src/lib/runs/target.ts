export const GOAL_TARGET_CHARS = 60;
export const DETAIL_CHARS = 90;

export function repoTarget(repoUrl: string): string | null {
  const match =
    /^https:\/\/(?:www\.)?github\.com\/([^/]+\/[^/]+?)(?:\.git)?(?:\/(?:tree|blob)\/.*)?\/?$/.exec(
      repoUrl.trim(),
    );
  return match?.[1] ?? null;
}

export function clipText(value: string, max: number): string | null {
  const text = value.replace(/\s+/g, " ").trim();
  if (text === "") return null;
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

function textField(input: Record<string, unknown>, key: string): string | null {
  const value = input[key];
  return typeof value === "string" ? clipText(value, GOAL_TARGET_CHARS) : null;
}

export function requestLabel(input: Record<string, unknown>): string | null {
  const request = textField(input, "request") ?? textField(input, "brief");
  if (request !== null) return request;
  if (typeof input.restoreVersionId === "string") return "Restore an earlier version";
  if (Array.isArray(input.ops)) return "Direct edit";
  if (input.mode === "branch") return "Branch of another project";
  if (typeof input.versionId === "string" && typeof input.repo === "string")
    return `Pull request to ${input.repo}`;
  return textField(input, "message");
}

export function runTarget(input: Record<string, unknown>): string | null {
  if (typeof input.repoUrl === "string") return repoTarget(input.repoUrl);
  if (typeof input.url === "string") {
    const repo = repoTarget(input.url);
    if (repo !== null) return repo;
    try {
      return new URL(input.url).hostname.replace(/^www\./, "");
    } catch {
      return null;
    }
  }
  return textField(input, "goal") ?? requestLabel(input);
}

export const STUDIO_MISSION_IDS: ReadonlySet<string> = new Set([
  "studio",
  "studio-code",
  "studio-code-ship",
  "studio-public",
  "studio-embed",
  "studio-ship",
]);

export const AGENT_MISSION_IDS: ReadonlySet<string> = new Set(["custom-agent"]);

export interface RunNameLookup {
  projects: ReadonlyMap<string, string>;
  agents: ReadonlyMap<string, string>;
}

export const NO_RUN_NAMES: RunNameLookup = { projects: new Map(), agents: new Map() };

export interface RunName {
  title: string | null;
  detail: string | null;
}

export function runNameRefs(input: Record<string, unknown>): {
  projectId: string | null;
  agentId: string | null;
} {
  return {
    projectId: typeof input.projectId === "string" ? input.projectId : null,
    agentId: typeof input.agentId === "string" ? input.agentId : null,
  };
}

function detailOf(input: Record<string, unknown>, key: string): string | null {
  const value = input[key];
  return typeof value === "string" ? clipText(value, DETAIL_CHARS) : null;
}

export function runName(
  mission: string,
  input: Record<string, unknown>,
  lookup: RunNameLookup = NO_RUN_NAMES,
): RunName {
  const refs = runNameRefs(input);
  if (STUDIO_MISSION_IDS.has(mission)) {
    const project = refs.projectId === null ? undefined : lookup.projects.get(refs.projectId);
    const detail = detailOf(input, "request") ?? detailOf(input, "brief") ?? requestLabel(input);
    return { title: project ?? detail, detail: project === undefined ? null : detail };
  }
  if (AGENT_MISSION_IDS.has(mission)) {
    const agent = refs.agentId === null ? undefined : lookup.agents.get(refs.agentId);
    const message = detailOf(input, "message");
    return { title: agent ?? message, detail: agent === undefined ? null : message };
  }
  const target = runTarget(input);
  const agent = refs.agentId === null ? undefined : lookup.agents.get(refs.agentId);
  return {
    title: target,
    detail: agent === undefined ? null : `Knowledge for ${agent}`,
  };
}
