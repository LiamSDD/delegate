import type { SearchHit } from "./docs/search";
import { DOCS_URL } from "./site";
import { matchScore, searchTerms, type WorkspaceSearchResult } from "./workspace-search";

export type CommandAction =
  | "new-run"
  | "toggle-theme"
  | "show-shortcuts"
  | "agent-focus"
  | "agent-reset"
  | "agent-copy-embed";

export type CommandGroup =
  | "Recent"
  | "Actions"
  | "Assistant"
  | "Projects"
  | "Runs"
  | "Agents"
  | "Workflows"
  | "Go to"
  | "Settings"
  | "Docs"
  | "Help";

export type CommandIcon =
  | "plus"
  | "contrast"
  | "keyboard"
  | "arrow"
  | "chat"
  | "chat-new"
  | "code"
  | "book"
  | "project"
  | "run"
  | "agent"
  | "workflow"
  | "settings";

export interface CommandDefinition {
  id: string;
  group: CommandGroup;
  label: string;
  detail?: string;
  keywords: readonly string[];
  icon: CommandIcon;
  href?: string;
  action?: CommandAction;
  scope?: RegExp;
  feature?: "studio";
}

export interface PaletteLink {
  href: string;
  label: string;
}

export interface PaletteSettingsPage extends PaletteLink {
  summary: string;
}

export interface PaletteContext {
  features: { studio: boolean };
  navigation: readonly PaletteLink[];
  settings: readonly PaletteSettingsPage[];
}

export const EMPTY_PALETTE_CONTEXT: PaletteContext = {
  features: { studio: false },
  navigation: [],
  settings: [],
};

export const ASSISTANT_PAGE = /^\/agents\/[^/]+\/?$/;
export const AGENT_COMMAND_EVENT = "delegate:agent-command";

export const GROUP_ORDER: readonly CommandGroup[] = [
  "Recent",
  "Actions",
  "Assistant",
  "Projects",
  "Runs",
  "Agents",
  "Workflows",
  "Go to",
  "Settings",
  "Docs",
  "Help",
];

export const COMMANDS: readonly CommandDefinition[] = [
  {
    id: "new-project",
    group: "Actions",
    label: "New project",
    keywords: ["studio", "build", "site", "website", "app"],
    icon: "plus",
    href: "/",
    feature: "studio",
  },
  {
    id: "new-run",
    group: "Actions",
    label: "New run",
    keywords: ["start", "mission", "goal", "url"],
    icon: "plus",
    action: "new-run",
  },
  {
    id: "toggle-theme",
    group: "Actions",
    label: "Toggle theme",
    keywords: ["dark", "light", "appearance"],
    icon: "contrast",
    action: "toggle-theme",
  },
  {
    id: "agent-focus",
    group: "Assistant",
    label: "Ask the assistant",
    keywords: ["chat", "question", "focus"],
    icon: "chat",
    action: "agent-focus",
    scope: ASSISTANT_PAGE,
  },
  {
    id: "agent-reset",
    group: "Assistant",
    label: "New conversation",
    keywords: ["reset", "clear", "chat"],
    icon: "chat-new",
    action: "agent-reset",
    scope: ASSISTANT_PAGE,
  },
  {
    id: "agent-copy-embed",
    group: "Assistant",
    label: "Copy embed snippet",
    keywords: ["widget", "script", "install"],
    icon: "code",
    action: "agent-copy-embed",
    scope: ASSISTANT_PAGE,
  },
  {
    id: "open-docs",
    group: "Help",
    label: "Open docs",
    keywords: ["architecture", "security", "adr", "guides", "help"],
    icon: "book",
    href: DOCS_URL,
  },
  {
    id: "show-shortcuts",
    group: "Help",
    label: "Keyboard shortcuts",
    keywords: ["keys", "hotkeys", "help"],
    icon: "keyboard",
    action: "show-shortcuts",
  },
];

const NAV_KEYWORDS: Readonly<Record<string, readonly string[]>> = {
  "/": ["home", "builder", "prompt"],
  "/projects": ["sites", "apps", "builds"],
  "/studio": ["goal", "audit", "x-ray", "mission"],
  "/runs": ["history", "trace"],
  "/agents": ["assistants", "chat", "widget"],
  "/workflows": ["automations", "triggers", "flows"],
  "/control": ["mission control", "approvals", "inbox", "usage"],
  "/evals": ["scoreboard", "quality", "pareto"],
  "/docs": ["documentation", "guides"],
  "/status": ["models", "health", "uptime"],
  "/settings": ["preferences", "workspace"],
};

export function navigationCommands(links: readonly PaletteLink[]): CommandDefinition[] {
  return links
    .filter((link) => link.href !== DOCS_URL)
    .map((link) => ({
      id: `go:${link.href}`,
      group: "Go to",
      label: link.href === "/" ? "Go to Home" : `Go to ${link.label}`,
      keywords: NAV_KEYWORDS[link.href] ?? [],
      icon: "arrow",
      href: link.href,
    }));
}

export function settingsCommands(pages: readonly PaletteSettingsPage[]): CommandDefinition[] {
  return pages.map((page) => ({
    id: `settings:${page.href}`,
    group: "Settings",
    label: page.href === "/settings" ? "Settings" : `Settings: ${page.label}`,
    detail: page.summary,
    keywords: [],
    icon: "settings",
    href: page.href,
  }));
}

const KIND_GROUP: Record<WorkspaceSearchResult["kind"], CommandGroup> = {
  project: "Projects",
  run: "Runs",
  agent: "Agents",
  workflow: "Workflows",
};

const KIND_ICON: Record<WorkspaceSearchResult["kind"], CommandIcon> = {
  project: "project",
  run: "run",
  agent: "agent",
  workflow: "workflow",
};

export function workspaceCommands(
  results: readonly WorkspaceSearchResult[],
  recent: boolean,
): CommandDefinition[] {
  return results.map((result) => ({
    id: `${result.kind}:${result.id}`,
    group: recent ? "Recent" : KIND_GROUP[result.kind],
    label: result.title,
    detail: result.detail,
    keywords: [],
    icon: KIND_ICON[result.kind],
    href: result.href,
  }));
}

export function docsCommands(hits: readonly SearchHit[]): CommandDefinition[] {
  return hits.map((hit) => ({
    id: `docs:${hit.href}`,
    group: "Docs",
    label: hit.heading ?? hit.title,
    detail: hit.heading === null ? hit.section : hit.title,
    keywords: [],
    icon: "book",
    href: hit.href,
  }));
}

export function commandsFor(
  commands: readonly CommandDefinition[],
  pathname: string,
  features: PaletteContext["features"],
): CommandDefinition[] {
  return commands.filter(
    (command) =>
      (command.feature === undefined || features[command.feature]) &&
      (command.scope === undefined || command.scope.test(pathname)),
  );
}

export function paletteCommands(context: PaletteContext, pathname: string): CommandDefinition[] {
  return [
    ...commandsFor(COMMANDS, pathname, context.features),
    ...navigationCommands(context.navigation),
    ...settingsCommands(context.settings),
  ];
}

const KIND_GROUP_SET: ReadonlySet<CommandGroup> = new Set(Object.values(KIND_GROUP));

const EMPTY_QUERY_GROUPS: ReadonlySet<CommandGroup> = new Set([
  "Recent",
  "Actions",
  "Assistant",
  "Go to",
  "Help",
]);

export function filterCommands(
  commands: readonly CommandDefinition[],
  query: string,
): CommandDefinition[] {
  const terms = searchTerms(query);
  const scored = commands
    .map((command, order) => ({
      command,
      order,
      score:
        terms.length === 0
          ? EMPTY_QUERY_GROUPS.has(command.group)
            ? 1
            : 0
          : command.group === "Recent"
            ? 0
            : command.group === "Docs" || KIND_GROUP_SET.has(command.group)
              ? 1
              : matchScore(
                  terms,
                  `${command.label} ${command.group}`,
                  [command.detail ?? "", ...command.keywords].join(" "),
                ),
    }))
    .filter((entry) => entry.score > 0);
  return scored
    .sort(
      (a, b) =>
        GROUP_ORDER.indexOf(a.command.group) - GROUP_ORDER.indexOf(b.command.group) ||
        b.score - a.score ||
        a.order - b.order,
    )
    .map((entry) => entry.command);
}

export function moveIndex(current: number, delta: number, length: number): number {
  if (length === 0) return 0;
  return (((current + delta) % length) + length) % length;
}

export interface Shortcut {
  keys: readonly string[];
  label: string;
}

export interface ShortcutGroup {
  title: string;
  shortcuts: readonly Shortcut[];
}

export function shortcutGroups(modifier: string): ShortcutGroup[] {
  return [
    {
      title: "Everywhere",
      shortcuts: [
        { keys: [modifier, "K"], label: "Search projects, runs, agents, settings and docs" },
        { keys: ["?"], label: "Show these shortcuts" },
        { keys: ["Esc"], label: "Close a dialog or menu" },
      ],
    },
    {
      title: "In search",
      shortcuts: [
        { keys: ["↑", "↓"], label: "Move through results" },
        { keys: ["Home", "End"], label: "First or last result" },
        { keys: ["↵"], label: "Open the selected result" },
      ],
    },
    {
      title: "In the Studio composer",
      shortcuts: [
        { keys: ["↵"], label: "Send" },
        { keys: ["Shift", "↵"], label: "New line" },
        { keys: ["↑"], label: "Recall the last request in an empty box" },
        { keys: ["Alt", "P"], label: "Switch between Build, Chat and Plan" },
        { keys: ["Esc"], label: "Stop the answer or build in progress" },
      ],
    },
  ];
}

export function isTypingTarget(target: EventTarget | null): boolean {
  if (typeof HTMLElement === "undefined" || !(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}
