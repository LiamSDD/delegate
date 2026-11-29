import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";

import { AgentManager } from "@/components/studio/agents/agent-manager";
import { PageShell } from "@/components/ui/page";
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
    <PageShell>
      <AgentManager
        initial={{
          id: agent.id,
          slug: agent.slug,
          version: agent.version,
          spec: agent.spec,
          webhookTokenPrefix: agent.webhookTokenPrefix,
        }}
        initialTab={isAgentTab(tab) ? tab : "edit"}
        specHash={agent.specHash}
        connectors={connectors}
        triggersEnabled={isAgentTriggersOn()}
        origin={requestOrigin(await headers())}
      />
    </PageShell>
  );
}
