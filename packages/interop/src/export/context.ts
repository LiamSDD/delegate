export const DELEGATE_TOKEN_PLACEHOLDER = "<DELEGATE_TOKEN>" as const;
export const DELEGATE_TOKEN_ENV = "DELEGATE_TOKEN" as const;
export const DELEGATE_SERVER_NAME = "delegate" as const;
export const PLATFORM_ENTRY_MISSION_ID = "autopilot" as const;

export interface ExportMission {
  id: string;
  title: string;
  description: string;
  required?: readonly string[] | undefined;
  optional?: readonly string[] | undefined;
}

export interface ExportAgent {
  slug: string;
  description: string;
  spec: { name: string; description?: string | undefined };
}

export interface ExportContext {
  origin: string;
  missions: readonly ExportMission[];
  agent?: ExportAgent | undefined;
  tokenPlaceholder: typeof DELEGATE_TOKEN_PLACEHOLDER;
}

export interface ExportFile {
  path: string;
  language: "markdown" | "json" | "json5" | "yaml" | "toml";
  content: string;
}

const TOKEN_LIKE = /dlg[a-z]{0,3}_[A-Za-z0-9_-]*/g;

export function scrubTokens(text: string): string {
  return text.replace(TOKEN_LIKE, DELEGATE_TOKEN_PLACEHOLDER);
}

export function scrubValue<T>(value: T): T {
  if (typeof value === "string") return scrubTokens(value) as T;
  if (Array.isArray(value)) return value.map((item: unknown) => scrubValue(item)) as T;
  if (value !== null && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [scrubTokens(key), scrubValue(item as unknown)]),
    ) as T;
  return value;
}

export function exportOrigin(ctx: ExportContext): string {
  const url = new URL(ctx.origin);
  if (url.protocol !== "https:" && url.protocol !== "http:")
    throw new Error("The origin must be an http or https URL.");
  return url.origin;
}

export function bearer(ctx: ExportContext): string {
  return `Bearer ${ctx.tokenPlaceholder}`;
}

export function mcpUrl(ctx: ExportContext): string {
  return `${exportOrigin(ctx)}/api/mcp`;
}

export function apiUrl(ctx: ExportContext, path: string): string {
  return `${exportOrigin(ctx)}/api/v1${path}`;
}

export function agentRunsPath(agent: ExportAgent): string {
  return `/agents/${encodeURIComponent(agent.slug)}/runs`;
}

export function skillName(ctx: ExportContext): string {
  if (ctx.agent === undefined) return DELEGATE_SERVER_NAME;
  const name = ctx.agent.slug
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 64)
    .replace(/-$/, "");
  return name === "" ? DELEGATE_SERVER_NAME : name;
}

export function displayName(ctx: ExportContext): string {
  return ctx.agent === undefined ? "Delegate" : ctx.agent.spec.name;
}

export function agentToolName(agent: ExportAgent): string {
  return `agent_${agent.slug}`;
}

export function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  const slice = text.slice(0, max - 1);
  const space = slice.lastIndexOf(" ");
  return `${(space > max / 2 ? slice.slice(0, space) : slice).trimEnd()}…`;
}

export function entryMission(ctx: ExportContext): ExportMission {
  return (
    ctx.missions.find((mission) => mission.id === PLATFORM_ENTRY_MISSION_ID) ?? {
      id: PLATFORM_ENTRY_MISSION_ID,
      title: "Autopilot",
      description: "Carries a goal through the missions it needs.",
      required: ["goal"],
      optional: ["url"],
    }
  );
}
