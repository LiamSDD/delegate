import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";

import { AgentManager } from "@/components/studio/agents/agent-manager";
import { requestOrigin } from "@/lib/agents/embed";
import { isAgentTab } from "@/lib/agents/tabs";
import { AgentApiError, readAgent } from "@/server/agents/api";
import { builderConnectors, isAgentStudioOn, isAgentTriggersOn } from "@/server/agents/builder";
import { currentGuest } from "@/server/page-session";

export const metadata: Metadata = { title: "Agent · Studio", robots: { index: false } };

export default async function StudioAgentPage({
  params,
  searchParams,
}: PageProps<"/studio/agents/[id]">) {
  if (!isAgentStudioOn()) notFound();
  const { id } = await params;
  const query = await searchParams;
  const guest = await currentGuest();
  if (guest === null) notFound();
  const agent = await readAgent(guest.app, guest.session, id).catch((error: unknown) => {
    if (error instanceof AgentApiError) return null;
    throw error;
  });
  if (agent === null) notFound();
  const connectors = await builderConnectors(guest.app, guest.session);
  const tab = Array.isArray(query.tab) ? query.tab[0] : query.tab;
  return (
    <div className="page flex flex-col gap-6 py-8 sm:py-10">
      <header className="flex min-w-0 flex-col gap-2">
        <Link
          href="/studio/agents"
          className="eyebrow self-start transition-colors hover:text-text"
        >
          Agents
        </Link>
        <h1 className="font-serif text-display-sm tracking-display break-words text-balance">
          {agent.spec.name}
        </h1>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-text-subtle">
          <code className="break-all">{agent.slug}</code>
          <span aria-hidden="true">·</span>
          <span className="tabular">{`version ${String(agent.version)}`}</span>
          <span aria-hidden="true">·</span>
          <code>{agent.specHash.slice(0, 12)}</code>
        </p>
      </header>
      <AgentManager
        initial={{
          id: agent.id,
          slug: agent.slug,
          version: agent.version,
          spec: agent.spec,
          webhookTokenPrefix: agent.webhookTokenPrefix,
        }}
        initialTab={isAgentTab(tab) ? tab : "edit"}
        connectors={connectors}
        triggersEnabled={isAgentTriggersOn()}
        origin={requestOrigin(await headers())}
      />
    </div>
  );
}
