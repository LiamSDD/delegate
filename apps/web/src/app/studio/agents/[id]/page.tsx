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
    <div className="mx-auto flex w-full max-w-content flex-col gap-8 px-6 pt-12 pb-24 md:pt-20">
      <header className="flex flex-col gap-3">
        <Link href="/studio/agents" className="self-start text-sm text-text-muted hover:text-text">
          Agents
        </Link>
        <h1 className="font-serif text-display-sm tracking-display break-words text-balance sm:text-display-md">
          {agent.spec.name}
        </h1>
        <p className="font-mono text-2xs text-text-subtle">
          {`${agent.slug} · version ${String(agent.version)} · ${agent.specHash.slice(0, 12)}`}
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
