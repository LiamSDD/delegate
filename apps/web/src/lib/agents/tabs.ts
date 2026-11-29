export const AGENT_TABS = [
  "edit",
  "chat",
  "knowledge",
  "memory",
  "tasks",
  "workflows",
  "usage",
  "settings",
  "share",
  "export",
] as const;
export type AgentTab = (typeof AGENT_TABS)[number];

export const AGENT_TAB_LABELS: Record<AgentTab, string> = {
  edit: "Edit",
  chat: "Test chat",
  knowledge: "Knowledge",
  memory: "Memory",
  tasks: "Tasks",
  workflows: "Workflows",
  usage: "Usage and logs",
  settings: "Settings",
  share: "Share and embed",
  export: "Export",
};

export function isAgentTab(value: string | undefined): value is AgentTab {
  return AGENT_TABS.some((tab) => tab === value);
}
