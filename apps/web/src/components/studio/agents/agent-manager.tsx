"use client";

import { type AgentSpec } from "@delegate/runtime";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { StudioTabPanel, StudioTabs, type TabItem } from "../tabs";
import { agentApi } from "./agent-client";
import {
  ActivityPanel,
  ExportPanel,
  KnowledgePanel,
  MemoryPanel,
  SettingsPanel,
  SharePanel,
} from "./agent-panels";
import { AgentBuilder } from "./builder/agent-builder";
import { saveAgent } from "./builder/client";
import { TestChat } from "./builder/test-chat";
import { type ConnectorOption } from "./builder/tool-picker";

export const AGENT_TABS = [
  "edit",
  "chat",
  "knowledge",
  "memory",
  "usage",
  "settings",
  "share",
  "export",
] as const;
export type AgentTab = (typeof AGENT_TABS)[number];

const TAB_LABELS: Record<AgentTab, string> = {
  edit: "Edit",
  chat: "Test chat",
  knowledge: "Knowledge",
  memory: "Memory",
  usage: "Usage and logs",
  settings: "Settings",
  share: "Share and embed",
  export: "Export",
};

export function isAgentTab(value: string | undefined): value is AgentTab {
  return AGENT_TABS.some((tab) => tab === value);
}

export interface ManagedAgent {
  id: string;
  slug: string;
  version: number;
  spec: AgentSpec;
  webhookTokenPrefix: string | null;
}

export function AgentManager({
  initial,
  initialTab,
  connectors,
  triggersEnabled,
  origin,
}: {
  initial: ManagedAgent;
  initialTab: AgentTab;
  connectors: readonly ConnectorOption[];
  triggersEnabled: boolean;
  origin: string;
}) {
  const router = useRouter();
  const [agent, setAgent] = useState(initial);
  const [tab, setTab] = useState<AgentTab>(initialTab);
  const items: TabItem<AgentTab>[] = AGENT_TABS.map((id) => ({ id, label: TAB_LABELS[id] }));

  const choose = (next: AgentTab) => {
    setTab(next);
    window.history.replaceState(null, "", `/studio/agents/${agent.id}?tab=${next}`);
  };

  const save = async (spec: AgentSpec) => {
    const saved = await saveAgent((input, init) => fetch(input, init), spec, {
      agentId: agent.id,
      version: agent.version,
    });
    setAgent((current) => ({ ...current, version: saved.version, spec, slug: spec.slug }));
  };

  return (
    <div className="flex flex-col gap-8">
      <StudioTabs group="agent" label="Agent" items={items} active={tab} onChange={choose} />
      <StudioTabPanel group="agent" id="edit" active={tab === "edit"}>
        <AgentBuilder
          key={`${agent.id}-${String(agent.version)}`}
          initial={{
            spec: agent.spec,
            agentId: agent.id,
            version: agent.version,
            webhookTokenPrefix: agent.webhookTokenPrefix,
          }}
          connectors={connectors}
          triggersEnabled={triggersEnabled}
          showTestChat={false}
          onSaved={(saved) => {
            setAgent((current) => ({
              ...current,
              version: saved.version,
              spec: saved.spec,
              slug: saved.spec.slug,
            }));
          }}
        />
      </StudioTabPanel>
      <StudioTabPanel group="agent" id="chat" active={tab === "chat"}>
        <div className="max-w-3xl">
          <TestChat agentId={agent.id} />
        </div>
      </StudioTabPanel>
      <StudioTabPanel group="agent" id="knowledge" active={tab === "knowledge"}>
        {tab === "knowledge" ? <KnowledgePanel agentId={agent.id} /> : null}
      </StudioTabPanel>
      <StudioTabPanel group="agent" id="memory" active={tab === "memory"}>
        {tab === "memory" ? <MemoryPanel agentId={agent.id} spec={agent.spec} /> : null}
      </StudioTabPanel>
      <StudioTabPanel group="agent" id="usage" active={tab === "usage"}>
        {tab === "usage" ? <ActivityPanel agentId={agent.id} /> : null}
      </StudioTabPanel>
      <StudioTabPanel group="agent" id="settings" active={tab === "settings"}>
        {tab === "settings" ? (
          <SettingsPanel
            key={String(agent.version)}
            spec={agent.spec}
            save={save}
            onArchive={async () => {
              await agentApi.archive(agent.id);
              router.push("/studio/agents");
            }}
          />
        ) : null}
      </StudioTabPanel>
      <StudioTabPanel group="agent" id="share" active={tab === "share"}>
        {tab === "share" ? (
          <SharePanel agentId={agent.id} spec={agent.spec} origin={origin} save={save} />
        ) : null}
      </StudioTabPanel>
      <StudioTabPanel group="agent" id="export" active={tab === "export"}>
        <ExportPanel agentId={agent.id} slug={agent.slug} />
      </StudioTabPanel>
    </div>
  );
}
