import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { AgentBuilder } from "@/components/agents/builder/agent-builder";
import { AgentApiError, readAgent } from "@/server/agents/api";
import { builderConnectors, isAgentBuilderOn, isAgentTriggersOn } from "@/server/agents/builder";
import { currentGuest } from "@/server/page-session";

export const metadata: Metadata = { title: "Edit agent" };

interface EditAgentPageProps {
  params: Promise<{ id: string }>;
}

export default async function EditAgentPage({ params }: EditAgentPageProps) {
  if (!isAgentBuilderOn()) notFound();
  const { id } = await params;
  const guest = await currentGuest();
  if (guest === null) notFound();
  const agent = await readAgent(guest.app, guest.session, id).catch((error: unknown) => {
    if (error instanceof AgentApiError) return null;
    throw error;
  });
  if (agent === null) notFound();
  const connectors = await builderConnectors(guest.app, guest.session);
  return (
    <div className="mx-auto flex max-w-content flex-col gap-8 px-6 pt-16 pb-24 md:pt-24">
      <header className="flex flex-col gap-4">
        <Link href="/agents" className="self-start text-sm text-text-muted hover:text-text">
          Agents
        </Link>
        <h1 className="font-serif text-display-md tracking-display break-words text-balance">
          {agent.spec.name}
        </h1>
        <p className="font-mono text-2xs text-text-subtle">
          {`${agent.slug} · version ${String(agent.version)} · ${agent.specHash.slice(0, 12)}`}
        </p>
      </header>
      <AgentBuilder
        key={`${agent.id}-${String(agent.version)}`}
        initial={{
          spec: agent.spec,
          agentId: agent.id,
          version: agent.version,
          webhookTokenPrefix: agent.webhookTokenPrefix,
        }}
        connectors={connectors}
        triggersEnabled={isAgentTriggersOn()}
      />
    </div>
  );
}
