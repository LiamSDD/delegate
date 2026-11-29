"use client";

import { type AgentSpec } from "@delegate/runtime";
import { MessagesSquare, Share2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useState } from "react";

import { AgentWorkflowsTab } from "@/components/flows/agent-workflows-tab";
import { TasksView } from "@/components/flows/tasks-view";
import { PageHeader } from "@/components/ui/page";
import { AGENT_TAB_LABELS, AGENT_TABS, type AgentTab } from "@/lib/agents/tabs";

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

export interface ManagedAgent {
  id: string;
  slug: string;
  version: number;
  spec: AgentSpec;
  webhookTokenPrefix: string | null;
}

function Column({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  return (
    <div className={`@container w-full min-w-0 ${wide ? "max-w-5xl" : "max-w-3xl"}`}>
      {children}
    </div>
  );
}

function modelLabel(spec: AgentSpec): string {
  return spec.model?.kind === "own" ? spec.model.model : "Free models";
}

export function AgentManager({
  initial,
  initialTab,
  specHash,
  connectors,
  triggersEnabled,
  origin,
}: {
  initial: ManagedAgent;
  initialTab: AgentTab;
  specHash: string;
  connectors: readonly ConnectorOption[];
  triggersEnabled: boolean;
  origin: string;
}) {
  const router = useRouter();
  const [agent, setAgent] = useState(initial);
  const [tab, setTab] = useState<AgentTab>(initialTab);
  const items: TabItem<AgentTab>[] = AGENT_TABS.map((id) => ({ id, label: AGENT_TAB_LABELS[id] }));
  const shared = agent.spec.share?.public === true;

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

  const panel = "motion-safe:animate-fade-in";

  return (
    <>
      <PageHeader
        eyebrow={
          <Link href="/studio/agents" className="transition-colors hover:text-text">
            Agents
          </Link>
        }
        title={agent.spec.name}
        description={agent.spec.description === "" ? undefined : agent.spec.description}
        actions={
          <>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                choose("chat");
              }}
            >
              <MessagesSquare aria-hidden="true" />
              Test
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                choose("share");
              }}
            >
              <Share2 aria-hidden="true" />
              Share
            </button>
          </>
        }
        meta={
          <>
            <span className={shared ? "badge badge-success" : "badge"}>
              {shared ? "Public" : "Private"}
            </span>
            <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <code className="break-all">{agent.slug}</code>
              <span aria-hidden="true">·</span>
              <span className="tabular">{`version ${String(agent.version)}`}</span>
              <span aria-hidden="true">·</span>
              <span className="break-all">{modelLabel(agent.spec)}</span>
              {agent.version === initial.version ? (
                <>
                  <span aria-hidden="true">·</span>
                  <code title="Hash of the saved definition">{specHash.slice(0, 12)}</code>
                </>
              ) : null}
            </span>
          </>
        }
      />
      <div className="@container flex min-w-0 flex-col gap-6 @3xl:gap-8">
        <div className="flex min-w-0">
          <StudioTabs
            group="agent"
            label="Agent"
            items={items}
            active={tab}
            onChange={choose}
            className="tablist"
          />
        </div>
        <StudioTabPanel group="agent" id="edit" active={tab === "edit"} className={panel}>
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
        <StudioTabPanel group="agent" id="chat" active={tab === "chat"} className={panel}>
          <Column>
            <TestChat agentId={agent.id} />
          </Column>
        </StudioTabPanel>
        <StudioTabPanel group="agent" id="knowledge" active={tab === "knowledge"} className={panel}>
          {tab === "knowledge" ? <KnowledgePanel agentId={agent.id} /> : null}
        </StudioTabPanel>
        <StudioTabPanel group="agent" id="memory" active={tab === "memory"} className={panel}>
          {tab === "memory" ? (
            <Column>
              <MemoryPanel agentId={agent.id} spec={agent.spec} />
            </Column>
          ) : null}
        </StudioTabPanel>
        <StudioTabPanel group="agent" id="tasks" active={tab === "tasks"} className={panel}>
          {tab === "tasks" ? (
            <Column wide>
              <TasksView agentId={agent.id} agentName={agent.spec.name} />
            </Column>
          ) : null}
        </StudioTabPanel>
        <StudioTabPanel group="agent" id="workflows" active={tab === "workflows"} className={panel}>
          {tab === "workflows" ? (
            <Column wide>
              <AgentWorkflowsTab agentId={agent.id} agentName={agent.spec.name} />
            </Column>
          ) : null}
        </StudioTabPanel>
        <StudioTabPanel group="agent" id="usage" active={tab === "usage"} className={panel}>
          {tab === "usage" ? (
            <Column wide>
              <ActivityPanel agentId={agent.id} />
            </Column>
          ) : null}
        </StudioTabPanel>
        <StudioTabPanel group="agent" id="settings" active={tab === "settings"} className={panel}>
          {tab === "settings" ? (
            <Column>
              <SettingsPanel
                key={String(agent.version)}
                spec={agent.spec}
                save={save}
                onArchive={async () => {
                  await agentApi.archive(agent.id);
                  router.push("/studio/agents");
                }}
              />
            </Column>
          ) : null}
        </StudioTabPanel>
        <StudioTabPanel group="agent" id="share" active={tab === "share"} className={panel}>
          {tab === "share" ? (
            <Column>
              <SharePanel agentId={agent.id} spec={agent.spec} origin={origin} save={save} />
            </Column>
          ) : null}
        </StudioTabPanel>
        <StudioTabPanel group="agent" id="export" active={tab === "export"} className={panel}>
          <Column>
            <ExportPanel agentId={agent.id} slug={agent.slug} />
          </Column>
        </StudioTabPanel>
      </div>
    </>
  );
}
